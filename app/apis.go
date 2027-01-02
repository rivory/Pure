package app

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"
	"unicode"

	"pureSQL/internal/apperr"
	"pureSQL/internal/jobs"
	"pureSQL/internal/model"
	"pureSQL/internal/query"
	"pureSQL/internal/schema"
	"pureSQL/internal/sshtunnel"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// The exported methods of the APIs are what the frontend can call: their names
// and arguments are the frontend's contract. Everything else is unexported,
// because Wails binds every exported method.

// connectionService is what ConnectionsAPI needs of internal/conn.
type connectionService interface {
	List(ctx context.Context) ([]model.Connection, error)
	Add(ctx context.Context, c model.Connection, creds model.Credentials) (model.Connection, error)
	Update(ctx context.Context, c model.Connection, creds model.Credentials) error
	SetActive(ctx context.Context, c model.Connection) error
	Connect(ctx context.Context, id string, creds model.Credentials) error
	Delete(ctx context.Context, id string) error
	Duplicate(ctx context.Context, id string) (model.Connection, error)
	TestSaved(ctx context.Context, id string) error
	TestSettings(ctx context.Context, conn model.Connection, creds model.Credentials) error
	TrustSSHHost(address, fingerprint string) error
	KeychainAvailable() bool
}

// schemaService is what SchemaAPI needs of internal/schema.
type schemaService interface {
	DatabaseNames(ctx context.Context, connUUID string) ([]string, error)
	Snapshot(ctx context.Context, connUUID, database string, refresh bool) (*schema.Snapshot, error)
	Definitions(ctx context.Context, connUUID, database string, oid uint32) (*schema.Definitions, error)
}

// tabStore is what TabsAPI needs of internal/store.
type tabStore interface {
	ListTabs(ctx context.Context) ([]model.Tab, error)
	ReplaceTabs(ctx context.Context, tabs []model.Tab) error
}

// queryService is what QueryAPI needs of internal/query.
type queryService interface {
	Open(ctx context.Context, connUUID, database string) (*query.Session, error)
	Session(id string) (*query.Session, bool)
	GetPage(resultID string, offset, limit int) (query.Page, error)
	GetSortedPage(resultID string, offset, limit, column int, desc bool) (query.Page, error)
	Find(resultID, needle string, column int, desc bool) (query.Found, error)
	Copy(resultID, format, table string, column int, desc bool, spans []query.Span) (query.Copied, error)
	RowIDs(resultID string, column int, desc bool, spans []query.Span) ([]int, error)
	Locate(resultID string, added []string, column int, desc bool) ([]int, error)
	Hold(resultID string, held bool) error
	Export(ctx context.Context, spec query.ExportSpec, path string, report func(query.ExportProgress)) error
	ExportPreview(spec query.ExportSpec) (string, error)
	// Close closes every session.
	Close()
}

// runTracker is what QueryAPI needs of the job registry: to stop a run by its
// ID (see Run), and to export in the background.
type runTracker interface {
	StartAs(parent context.Context, id string, fn jobs.Func) error
	Track(parent context.Context, id string) (context.Context, func(), error)
	Cancel(id string) error
}

// fileChooser asks the user for a file.
type fileChooser interface {
	// Choose returns the path of the chosen file, or "" if the user cancelled.
	Choose(ctx context.Context, title string, patterns string) (string, error)
}

// wailsFiles is the native file dialogs of the Wails runtime.
type wailsFiles struct{}

func (wailsFiles) Choose(ctx context.Context, title, patterns string) (string, error) {
	return runtime.OpenFileDialog(ctx, runtime.OpenDialogOptions{
		Title:   title,
		Filters: []runtime.FileFilter{{DisplayName: "Certificates", Pattern: patterns}},
	})
}

// fileSaver asks the user where to save a file.
type fileSaver interface {
	// Save returns the path chosen, or "" if the user cancelled. The dialog asks
	// before it gives the path of a file that exists.
	Save(ctx context.Context, name string, format exportFormat) (string, error)
}

func (wailsFiles) Save(ctx context.Context, name string, format exportFormat) (string, error) {
	return runtime.SaveFileDialog(ctx, runtime.SaveDialogOptions{
		Title:                "Export results",
		DefaultFilename:      name,
		CanCreateDirectories: true,
		Filters:              []runtime.FileFilter{{DisplayName: format.label, Pattern: "*." + format.extension}},
	})
}

// exportFormat is a format as the save dialog shows it.
type exportFormat struct{ label, extension string }

var exportFormats = map[string]exportFormat{
	"csv":    {"CSV", "csv"},
	"json":   {"JSON", "json"},
	"insert": {"SQL", "sql"},
}

// fileName makes a name the save dialog can offer from a title, which can come from
// a server. Only letters and digits of any language, spaces, - _ and . stay: the
// rest is not allowed in a file name somewhere, or means something to a shell.
func fileName(title, extension string) string {
	name := strings.Trim(strings.Map(func(r rune) rune {
		// The marks are the accents and vowels that go with a letter.
		if unicode.In(r, unicode.L, unicode.M, unicode.Nd) || strings.ContainsRune(" -_.", r) {
			return r
		}
		return '-'
	}, title), " .")
	if name == "" {
		name = "result"
	}
	return name + "." + extension
}

// maxCertificateSize bounds the file read as a certificate: a file of several
// certificates is a few KB, so a large one is not one.
const maxCertificateSize = 1 << 20

// ConnectionsAPI lists, adds, edits and activates saved connections.
type ConnectionsAPI struct {
	base  func() context.Context
	svc   func() connectionService
	files fileChooser
}

// ChooseCertificate opens a file dialog for a root certificate and returns its
// PEM text, or "" if the user cancelled. The file is read here, so that the
// frontend never needs a path and the connection keeps working if the file
// moves. A file that holds no certificate is a validation error.
func (a *ConnectionsAPI) ChooseCertificate() (string, error) {
	path, err := a.files.Choose(a.base(), "Choose a root certificate", "*.pem;*.crt;*.cer")
	if err != nil {
		return "", fail("ChooseCertificate", err)
	}
	if path == "" {
		return "", nil
	}

	pem, err := readCertificate(path)
	if err != nil {
		return "", fail("ChooseCertificate", err)
	}

	return pem, nil
}

func readCertificate(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()

	data, err := io.ReadAll(io.LimitReader(f, maxCertificateSize+1))
	if err != nil {
		return "", err
	}
	if len(data) > maxCertificateSize {
		return "", &model.ValidationError{Msg: fmt.Sprintf("%s is too large to be a certificate", f.Name())}
	}
	if _, err := model.ParseRootCert(string(data)); err != nil {
		return "", err
	}

	return string(data), nil
}

// ListConnections returns the saved connections, without passwords.
func (a *ConnectionsAPI) ListConnections() ([]model.Connection, error) {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	conns, err := a.svc().List(ctx)
	if err != nil {
		return nil, fail("ListConnections", err)
	}

	return conns, nil
}

// AddConnection tests and saves a new connection and returns it, as
// ListConnections would (no password; SavePassword is false on a computer
// without a keychain, whatever was asked).
func (a *ConnectionsAPI) AddConnection(conn model.Connection, creds model.Credentials) (model.Connection, error) {
	timeout := testTimeout(conn)
	ctx, cancel := withTimeout(a.base(), timeout)
	defer cancel()

	saved, err := a.svc().Add(ctx, conn, creds)
	if err != nil {
		return model.Connection{}, fail("AddConnection", explainTimeout(err, timeout))
	}

	return saved, nil
}

// TestSettings checks that the server accepts the settings of the form, new or
// edited, and saves nothing. For a connection that exists (it has a UUID), an
// empty secret means the one Go knows.
func (a *ConnectionsAPI) TestSettings(conn model.Connection, creds model.Credentials) error {
	timeout := testTimeout(conn)
	ctx, cancel := withTimeout(a.base(), timeout)
	defer cancel()

	return fail("TestSettings", explainTimeout(a.svc().TestSettings(ctx, conn, creds), timeout))
}

func testTimeout(conn model.Connection) time.Duration {
	if conn.SSH.Enabled {
		return addSSHConnectionTestTimeout
	}

	return addConnectionTestTimeout
}

// explainTimeout says which server did not answer: "context deadline exceeded"
// tells the user nothing. A tunnel says it itself.
func explainTimeout(err error, timeout time.Duration) error {
	var tunnel *sshtunnel.Error
	if !errors.Is(err, context.DeadlineExceeded) || errors.As(err, &tunnel) {
		return err
	}
	e := apperr.New(apperr.CodeConnRefused, fmt.Sprintf("The server did not answer within %d seconds. Check the host and the port.", int(timeout.Seconds())))
	e.Retryable = true

	return e
}

// UpdateConnection tests and saves the new settings of a connection. An empty
// password keeps the stored one, and is PASSWORD_REQUIRED when the address, the
// user, the SSH settings or the encryption changed so that it would go elsewhere.
// An empty SSH secret keeps the stored one, unless the SSH settings changed.
func (a *ConnectionsAPI) UpdateConnection(conn model.Connection, creds model.Credentials) error {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	return fail("UpdateConnection", a.svc().Update(ctx, conn, creds))
}

// SetActiveConnection makes a saved connection the active one. Only its UUID
// is used.
func (a *ConnectionsAPI) SetActiveConnection(conn model.Connection) error {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	return fail("SetActiveConnection", a.svc().SetActive(ctx, conn))
}

// Connect makes a saved connection the active one with the secrets typed for it.
// The frontend calls it after a PASSWORD_REQUIRED or SSH_SECRET_REQUIRED error,
// or to retry with new ones; an empty one means the one Go knows. A wrong
// password is AUTH_FAILED, a wrong SSH secret SSH_AUTH_FAILED. The calls must not overlap: two
// at once run one after the other, and the last to finish wins.
func (a *ConnectionsAPI) Connect(connUUID string, creds model.Credentials) error {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	return fail("Connect", a.svc().Connect(ctx, connUUID, creds))
}

// DeleteConnection removes a saved connection, its saved password and its open
// pools. If it was the active connection, there is none afterwards. An unknown
// UUID is a NOT_FOUND error.
func (a *ConnectionsAPI) DeleteConnection(connUUID string) error {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	return fail("DeleteConnection", a.svc().Delete(ctx, connUUID))
}

// DuplicateConnection saves a copy of a connection, named "X copy", and returns
// it. Its password is copied inside Go. An unknown UUID is a NOT_FOUND error.
func (a *ConnectionsAPI) DuplicateConnection(connUUID string) (model.Connection, error) {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	copied, err := a.svc().Duplicate(ctx, connUUID)
	if err != nil {
		return model.Connection{}, fail("DuplicateConnection", err)
	}

	return copied, nil
}

// TestConnection checks that the server accepts a saved connection, without
// making it the active one. PASSWORD_REQUIRED means that its password is not
// known in this session.
func (a *ConnectionsAPI) TestConnection(connUUID string) error {
	ctx, cancel := withTimeout(a.base(), connectionsTimeout)
	defer cancel()

	return fail("TestConnection", a.svc().TestSaved(ctx, connUUID))
}

// TrustSSHHost saves the key of an SSH server, after an SSH_HOST_UNKNOWN error
// and once the user has checked its fingerprint. Both arguments come from that
// error. Only the key Go saw at that address is saved, so another fingerprint
// is a VALIDATION error.
func (a *ConnectionsAPI) TrustSSHHost(address string, fingerprint string) error {
	return fail("TrustSSHHost", a.svc().TrustSSHHost(address, fingerprint))
}

// DescribeCertificate returns the name, issuer and end of validity of each
// certificate in PEM text, for the connection form to show. Text that holds no
// certificate is a VALIDATION error.
func (a *ConnectionsAPI) DescribeCertificate(pem string) ([]model.CertificateInfo, error) {
	infos, err := model.DescribeRootCert(pem)
	if err != nil {
		return nil, fail("DescribeCertificate", err)
	}

	return infos, nil
}

// KeychainAvailable reports whether this computer can keep passwords across
// runs. When it cannot, the form offers no "save password".
func (a *ConnectionsAPI) KeychainAvailable() bool {
	return a.svc().KeychainAvailable()
}

// SchemaAPI reads the databases of a server and the structure of one database.
type SchemaAPI struct {
	base func() context.Context
	svc  func() schemaService
}

// ListDatabaseNames returns the names of the databases a saved connection's
// server accepts connections to, in order.
func (a *SchemaAPI) ListDatabaseNames(connUUID string) ([]string, error) {
	names, err := a.svc().DatabaseNames(a.base(), connUUID)
	if err != nil {
		return nil, fail("ListDatabaseNames", err)
	}

	return names, nil
}

// GetSnapshot returns the structure of a database of a saved connection (its
// own database when database is empty): schemas, tables, views, columns, keys
// and foreign keys. It is read once and kept; refresh reads it again.
func (a *SchemaAPI) GetSnapshot(connUUID, database string, refresh bool) (*schema.Snapshot, error) {
	snap, err := a.svc().Snapshot(a.base(), connUUID, database, refresh)
	if err != nil {
		return nil, fail("GetSnapshot", err)
	}

	return snap, nil
}

// GetDefinitions returns what one table or view of a database is made of, as
// SQL: its constraints, its indexes and the SELECT of a view. oid is the one the
// snapshot gives.
func (a *SchemaAPI) GetDefinitions(connUUID, database string, oid uint32) (*schema.Definitions, error) {
	defs, err := a.svc().Definitions(a.base(), connUUID, database, oid)
	if err != nil {
		return nil, fail("GetDefinitions", err)
	}

	return defs, nil
}

// TabsAPI keeps the query tabs from one run of the application to the next.
type TabsAPI struct {
	base  func() context.Context
	store func() (tabStore, error)
}

// LoadTabs returns the tabs saved last, in their order.
func (a *TabsAPI) LoadTabs() ([]model.Tab, error) {
	st, err := a.store()
	if err != nil {
		return nil, fail("LoadTabs", err)
	}
	ctx, cancel := withTimeout(a.base(), tabsTimeout)
	defer cancel()

	tabs, err := st.ListTabs(ctx)
	if err != nil {
		return nil, fail("LoadTabs", err)
	}

	return tabs, nil
}

// SaveTabs replaces the saved tabs with these.
func (a *TabsAPI) SaveTabs(tabs []model.Tab) error {
	st, err := a.store()
	if err != nil {
		return fail("SaveTabs", err)
	}
	ctx, cancel := withTimeout(a.base(), tabsTimeout)
	defer cancel()

	return fail("SaveTabs", st.ReplaceTabs(ctx, tabs))
}

// maxPageRows is the most rows GetPage returns: a page crosses to the window as
// one message.
const maxPageRows = 1000

// QueryAPI runs the SQL of the tabs. A tab opens a session (its own connection,
// with its transaction and settings), runs scripts on it and closes it when the
// tab closes. The frontend does not call it yet: the query screen comes with the
// last PR of stage S1.
type QueryAPI struct {
	base func() context.Context
	svc  func() queryService
	runs runTracker
	// files is the save dialog of ExportResult.
	files fileSaver
	// history keeps what was run; nil keeps nothing.
	history *HistoryAPI
}

// OpenSession opens a connection for a tab on a database of the saved
// connection (its own database when database is empty) and returns the session
// ID.
func (a *QueryAPI) OpenSession(connUUID string, database string) (string, error) {
	s, err := a.svc().Open(a.base(), connUUID, database)
	if err != nil {
		return "", fail("OpenSession", err)
	}

	return s.ID(), nil
}

// CloseSession rolls back what the session left open and closes it. A session
// that is not there (closed already) is not an error.
func (a *QueryAPI) CloseSession(sessionID string) error {
	s, ok := a.svc().Session(sessionID)
	if !ok {
		return nil
	}

	return fail("CloseSession", s.Close(a.base()))
}

// CloseAllSessions closes every session, rolling back what they left open. The
// window calls it once when it loads: a reload (in development) forgets its
// session IDs and leaves the connections behind.
func (a *QueryAPI) CloseAllSessions() error {
	a.svc().Close()

	return nil
}

// Run runs a script on a session. runID is chosen by the caller (a UUID) so that
// Cancel(runID) can stop the run: the call returns when the run is over. A
// statement that fails or is cancelled is in the result, not an error. A script
// that changes data in bulk answers CONFIRM_REQUIRED until request.Confirmed is
// set.
func (a *QueryAPI) Run(sessionID string, runID string, request query.Request) (*query.Result, error) {
	ctx, release, err := a.runs.Track(a.base(), runID)
	if err != nil {
		return nil, fail("Run", err)
	}
	defer release()

	s, err := a.session(sessionID)
	if err != nil {
		return nil, fail("Run", err)
	}

	started := time.Now()
	res, err := s.Run(ctx, request)
	if a.history != nil && !request.Unrecorded {
		connUUID, database := s.Connection()
		a.history.record(connUUID, database, request.SQL, started, res, err)
	}
	if err != nil {
		return nil, fail("Run", err)
	}

	return res, nil
}

// Explain returns the plan of one statement on a session, and measures it by
// running it when request.Analyze is set. Either way nothing it writes is kept,
// and it is not in the history. runID works as in Run. An error of the statement
// is in the plan; measuring a statement that writes answers CONFIRM_REQUIRED or
// CONFIRM_PRODUCTION until request.Confirmed is set.
func (a *QueryAPI) Explain(sessionID string, runID string, request query.ExplainRequest) (*query.Plan, error) {
	ctx, release, err := a.runs.Track(a.base(), runID)
	if err != nil {
		return nil, fail("Explain", err)
	}
	defer release()

	s, ok := a.svc().Session(sessionID)
	if !ok {
		return nil, fail("Explain", apperr.New(apperr.CodeNotFound, "This tab has no connection open. Open it again."))
	}
	plan, err := s.Explain(ctx, request)
	if err != nil {
		return nil, fail("Explain", err)
	}

	return plan, nil
}

// Statements cuts a script into its statements, with their byte offsets in it,
// so that the editor can run the one under the cursor. It does not talk to the
// server.
func (a *QueryAPI) Statements(script string) []query.Statement {
	if stmts := query.Split(script); stmts != nil {
		return stmts
	}

	return []query.Statement{}
}

// Conditions returns the conditions of the WHERE of a SELECT from one table, those
// that AND joins, as they are written. It is empty for any other SQL. It does not
// talk to the server.
func (a *QueryAPI) Conditions(sql string) []string {
	return query.Conditions(sql)
}

// Filter returns a SELECT from one table with its conditions changed: by the value
// of a cell, or without one of them, or without any. It does not run it. SQL that
// is not recognised, or a value that cannot be written exactly, is a VALIDATION
// error.
func (a *QueryAPI) Filter(sessionID string, change query.FilterChange) (string, error) {
	s, err := a.session(sessionID)
	if err != nil {
		return "", fail("Filter", err)
	}
	ctx, cancel := withTimeout(a.base(), cellTimeout)
	defer cancel()

	sql, err := s.Filter(ctx, change)
	if err != nil {
		return "", fail("Filter", err)
	}

	return sql, nil
}

// GetPage returns rows of a result set a run produced: limit rows (1 to 1000)
// from offset. A result that was dropped to free memory is NOT_FOUND.
func (a *QueryAPI) GetPage(resultID string, offset int, limit int) (query.Page, error) {
	if limit < 1 || limit > maxPageRows || offset < 0 {
		return query.Page{}, fail("GetPage", apperr.New(apperr.CodeValidation,
			fmt.Sprintf("limit must be 1 to %d and offset 0 or more", maxPageRows)))
	}
	page, err := a.svc().GetPage(resultID, offset, limit)
	if err != nil {
		return query.Page{}, fail("GetPage", err)
	}

	return page, nil
}

// GetSortedPage is GetPage with the rows of the result set ordered by the
// column at this index (from 0), NULLs last. The query is not run again.
func (a *QueryAPI) GetSortedPage(resultID string, offset int, limit int, column int, desc bool) (query.Page, error) {
	if limit < 1 || limit > maxPageRows || offset < 0 {
		return query.Page{}, fail("GetSortedPage", apperr.New(apperr.CodeValidation,
			fmt.Sprintf("limit must be 1 to %d and offset 0 or more", maxPageRows)))
	}
	page, err := a.svc().GetSortedPage(resultID, offset, limit, column, desc)
	if err != nil {
		return query.Page{}, fail("GetSortedPage", err)
	}

	return page, nil
}

// Find lists the cells of a result set that hold a text, over every row kept.
// column and desc are the sort on screen, column -1 for none.
func (a *QueryAPI) Find(resultID string, needle string, column int, desc bool) (query.Found, error) {
	found, err := a.svc().Find(resultID, needle, column, desc)
	if err != nil {
		return query.Found{}, fail("Find", err)
	}

	return found, nil
}

// CopyResult writes rows of a result set as text for the clipboard: format is
// "csv", "json", "insert" or "tsv", table the name the INSERTs write to, column
// and desc the sort on screen (column -1 for none), and spans the rows selected,
// none for every row kept.
func (a *QueryAPI) CopyResult(resultID string, format string, table string, column int, desc bool, spans []query.Span) (query.Copied, error) {
	copied, err := a.svc().Copy(resultID, format, table, column, desc, spans)
	if err != nil {
		return query.Copied{}, fail("CopyResult", err)
	}

	return copied, nil
}

// RowIDs returns the numbers of the rows selected in a result set, which name
// them in a change set whatever the sort. The arguments are those of CopyResult.
func (a *QueryAPI) RowIDs(resultID string, column int, desc bool, spans []query.Span) ([]int, error) {
	ids, err := a.svc().RowIDs(resultID, column, desc, spans)
	if err != nil {
		return nil, fail("RowIDs", err)
	}

	return ids, nil
}

// Locate returns the places of the rows that Apply added in a result set that was
// read after it. added is from its result; column and desc are as in CopyResult.
// A row that the query does not return has no place.
func (a *QueryAPI) Locate(resultID string, added []string, column int, desc bool) ([]int, error) {
	places, err := a.svc().Locate(resultID, added, column, desc)
	if err != nil {
		return nil, fail("Locate", err)
	}

	return places, nil
}

// Hold keeps a result set in memory while it has changes waiting, or lets it go.
func (a *QueryAPI) Hold(resultID string, held bool) error {
	return fail("Hold", a.svc().Hold(resultID, held))
}

// cellTimeout is how long reading one cell may take.
const cellTimeout = 10 * time.Second

// CellText returns the whole value of a cell as PostgreSQL writes it, for the
// editor to start from. A cell changed since it was read is a CONFLICT.
func (a *QueryAPI) CellText(sessionID string, resultID string, row int, column int) (string, error) {
	s, err := a.session(sessionID)
	if err != nil {
		return "", fail("CellText", err)
	}
	ctx, cancel := withTimeout(a.base(), cellTimeout)
	defer cancel()

	text, err := s.CellText(ctx, resultID, row, column)
	if err != nil {
		return "", fail("CellText", err)
	}

	return text, nil
}

// RowValues returns the values of a row for a copy of it to start from, without its
// primary key and the columns the database fills in. A row changed since it was
// read is a CONFLICT.
func (a *QueryAPI) RowValues(sessionID string, resultID string, row int) ([]query.CellChange, error) {
	s, err := a.session(sessionID)
	if err != nil {
		return nil, fail("RowValues", err)
	}
	ctx, cancel := withTimeout(a.base(), cellTimeout)
	defer cancel()

	values, err := s.RowValues(ctx, resultID, row)
	if err != nil {
		return nil, fail("RowValues", err)
	}

	return values, nil
}

// ExportResult asks where to save, then writes a result to that file in the
// background: jobID (a UUID, not in use) names the events, "job:<id>:progress"
// with an ExportProgress, then "done" or "error", and Cancel stops it. The
// caller listens before it calls, because a short export can end before this
// returns. suggestedName is the file name to offer, without its extension. It
// returns the path, or "" when the user closed the dialog and nothing began.
func (a *QueryAPI) ExportResult(jobID string, spec query.ExportSpec, suggestedName string) (string, error) {
	format, ok := exportFormats[spec.Format]
	if !ok {
		return "", fail("ExportResult", apperr.New(apperr.CodeValidation, "A result is exported as csv, json or insert."))
	}
	path, err := a.files.Save(a.base(), fileName(suggestedName, format.extension), format)
	if err != nil {
		return "", fail("ExportResult", err)
	}
	if path == "" {
		return "", nil
	}

	svc := a.svc()
	err = a.runs.StartAs(a.base(), jobID, func(ctx context.Context, report func(any)) error {
		return fail("ExportResult", svc.Export(ctx, spec, path, func(p query.ExportProgress) { report(p) }))
	})
	if err != nil {
		return "", fail("ExportResult", err)
	}

	return path, nil
}

// ExportPreview returns the first lines ExportResult would write.
func (a *QueryAPI) ExportPreview(spec query.ExportSpec) (string, error) {
	text, err := a.svc().ExportPreview(spec)
	if err != nil {
		return "", fail("ExportPreview", err)
	}

	return text, nil
}

// reviewTimeout is above what the session gives itself to read the foreign keys.
const reviewTimeout = 15 * time.Second

// Preview checks a change set and shows what it would do. For deletes it asks the
// server which linked rows go with them; nothing is written.
func (a *QueryAPI) Preview(sessionID string, changes query.ChangeSet) (*query.Review, error) {
	s, err := a.session(sessionID)
	if err != nil {
		return nil, fail("Preview", err)
	}
	ctx, cancel := withTimeout(a.base(), reviewTimeout)
	defer cancel()

	review, err := s.Review(ctx, changes)
	if err != nil {
		return nil, fail("Preview", err)
	}

	return review, nil
}

// Apply writes a change set in one transaction, or nothing of it. runID is as in
// Run. A change that fails is in the result. An error is a refusal, before
// anything was sent (CONFIRM_PRODUCTION until confirmed is set, for one), or a
// lost connection, whose message says whether the changes can have been saved.
func (a *QueryAPI) Apply(sessionID string, runID string, changes query.ChangeSet, confirmed bool) (*query.ApplyResult, error) {
	ctx, release, err := a.runs.Track(a.base(), runID)
	if err != nil {
		return nil, fail("Apply", err)
	}
	defer release()

	s, err := a.session(sessionID)
	if err != nil {
		return nil, fail("Apply", err)
	}
	review, err := s.Preview(changes)
	if err != nil {
		return nil, fail("Apply", err)
	}

	started := time.Now()
	res, err := s.Apply(ctx, changes, confirmed)
	if a.history != nil {
		connUUID, database := s.Connection()
		a.history.recordChanges(connUUID, database, review.SQL, started, res, err)
	}
	if err != nil {
		return nil, fail("Apply", err)
	}

	return res, nil
}

func (a *QueryAPI) session(id string) (*query.Session, error) {
	s, ok := a.svc().Session(id)
	if !ok {
		return nil, apperr.New(apperr.CodeNotFound, "This tab has no connection open. Open it again.")
	}

	return s, nil
}

// Cancel stops the run or the export with the given ID. A run that ended already is a
// NOT_FOUND error, which the caller can ignore.
func (a *QueryAPI) Cancel(id string) error {
	return fail("Cancel", a.runs.Cancel(id))
}

// windowRuntime is the window of the application.
type windowRuntime interface {
	IsMaximised(ctx context.Context) bool
	Maximise(ctx context.Context)
	Unmaximise(ctx context.Context)
}

// wailsWindow is the window as the Wails runtime has it.
type wailsWindow struct{}

func (wailsWindow) IsMaximised(ctx context.Context) bool { return runtime.WindowIsMaximised(ctx) }
func (wailsWindow) Maximise(ctx context.Context)         { runtime.WindowMaximise(ctx) }
func (wailsWindow) Unmaximise(ctx context.Context)       { runtime.WindowUnmaximise(ctx) }

// WindowAPI controls the window.
type WindowAPI struct {
	base func() context.Context
	rt   windowRuntime
}

// TitleBarPressedDouble maximises the window, or restores it if it is
// maximised. The frontend calls it on a double click on its own title bar.
func (a *WindowAPI) TitleBarPressedDouble() {
	ctx := a.base()
	if a.rt.IsMaximised(ctx) {
		a.rt.Unmaximise(ctx)
	} else {
		a.rt.Maximise(ctx)
	}
}

// SettingsAPI will hold the application settings (theme, motion). It has no
// methods yet, and the struct exists so that the bound API set is stable.
type SettingsAPI struct{}
