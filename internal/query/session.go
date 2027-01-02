package query

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"sync"
	"time"
	"unicode/utf8"

	"pureSQL/internal/apperr"
	"pureSQL/internal/conn"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// TxStatus is where the session is in a transaction.
type TxStatus string

const (
	TxIdle   TxStatus = "idle"
	TxActive TxStatus = "in_transaction"
	// TxFailed: a statement failed inside a transaction. Only ROLLBACK works.
	TxFailed TxStatus = "failed"
)

func txStatus(b byte) TxStatus {
	switch b {
	case 'T':
		return TxActive
	case 'E':
		return TxFailed
	}
	return TxIdle
}

// Policy says who wrote the SQL and so what it may do. Only the user's own SQL
// runs for now; the AI policy comes with the AI phase.
type Policy string

// PolicyUser is SQL the user typed.
const PolicyUser Policy = "user"

// Request is a run: one or more statements.
type Request struct {
	SQL    string `json:"sql"`
	Policy Policy `json:"policy"`
	// Confirmed says the user saw the CONFIRM_REQUIRED warning of this script
	// and wants it to run.
	Confirmed bool `json:"confirmed"`
	// Unrecorded says the application runs this on its own, to show the rows
	// again after changing them, so it is not kept in the history.
	Unrecorded bool `json:"unrecorded,omitempty"`
}

// Column describes a column of a result set.
type Column struct {
	// TableOID is the table the column was read from, 0 for an expression.
	TableOID uint32 `json:"tableOid"`
	Name     string `json:"name"`
	TypeOID  uint32 `json:"typeOid"`
	TypeName string `json:"typeName"`
	// Filterable: the rows can be filtered by a value of the column (see
	// Session.Filter).
	Filterable bool `json:"filterable,omitempty"`

	// attnum is the number of the column in its table, negative for a system one.
	attnum int16
}

// ResultSet is the rows a statement returned. Rows holds the first page; the
// others come from Engine.GetPage with ID.
type ResultSet struct {
	ID      string   `json:"id"`
	Columns []Column `json:"columns"`
	Rows    [][]any  `json:"rows"`
	// RowCount is how many rows are kept (and can be paged).
	RowCount int `json:"rowCount"`
	// Truncated is true when more rows came than were kept; TruncatedBy says
	// why: "rows" (the cap per result set) or "memory" (the shared budget).
	Truncated   bool   `json:"truncated"`
	TruncatedBy string `json:"truncatedBy,omitempty"`
	// Edit says what can be changed in the rows.
	Edit *Edit `json:"edit,omitempty"`
	// Rerunnable: the set is truncated and its statement only reads, so an
	// export can run it again for all the rows (ExportSpec.AllRows). That also
	// needs a session with no transaction open.
	Rerunnable bool `json:"rerunnable"`
}

// Page is a slice of a result set.
type Page struct {
	Rows   [][]any `json:"rows"`
	Offset int     `json:"offset"`
	Total  int     `json:"total"`
	// RowIDs are the numbers of the rows in the order they were read, which a
	// sort does not change. A change names its row with one.
	RowIDs []int `json:"rowIds"`
}

// Notice is a message the server sent while a statement ran (RAISE NOTICE).
type Notice struct {
	Severity string `json:"severity"`
	Code     string `json:"code"`
	Message  string `json:"message"`
	Detail   string `json:"detail,omitempty"`
	Hint     string `json:"hint,omitempty"`
}

// StatementError is the error of a statement. Position is a byte offset in the
// script that was run, or -1 when the server gave none.
type StatementError struct {
	Code     string `json:"code"`
	SQLState string `json:"sqlState"`
	Message  string `json:"message"`
	Detail   string `json:"detail,omitempty"`
	Hint     string `json:"hint,omitempty"`
	Position int    `json:"position"`
}

// StatementResult is the outcome of one statement of a run.
type StatementResult struct {
	Index        int             `json:"index"`
	Start        int             `json:"start"`
	End          int             `json:"end"`
	Command      string          `json:"command"`
	RowsAffected int64           `json:"rowsAffected"`
	DurationMs   float64         `json:"durationMs"`
	Set          *ResultSet      `json:"set,omitempty"`
	Error        *StatementError `json:"error,omitempty"`
	Notices      []Notice        `json:"notices,omitempty"`
	// TxBegan: a transaction starts after this statement, so what ran before it
	// is not part of it.
	TxBegan bool `json:"txBegan,omitempty"`
}

// Result is the outcome of a run. It stops at the first statement that fails;
// Skipped counts the ones after it, which were not run.
type Result struct {
	Statements []StatementResult `json:"statements"`
	Skipped    int               `json:"skipped"`
	TxStatus   TxStatus          `json:"txStatus"`
	DurationMs float64           `json:"durationMs"`
	// SchemaChanged is true when the run committed a change of the database's
	// structure, so what was read of it is out of date.
	SchemaChanged bool `json:"schemaChanged"`
	// TxStatements counts the statements that ran in the open transaction,
	// without its BEGIN, and TxStartedAt is when it began, in Unix
	// milliseconds. Both are 0 when none is open.
	TxStatements int   `json:"txStatements"`
	TxStartedAt  int64 `json:"txStartedAt"`
}

// maxNotices is how many notices of one statement are kept.
const maxNotices = 1000

// Session is a SQL tab's connection: its transaction, search_path and other
// settings last between runs. One run goes at a time.
type Session struct {
	engine *Engine
	cs     *conn.Session
	id     string

	// runMu is held for the length of a run, and by the code that closes the
	// connection, so that nobody closes it under a statement.
	runMu sync.Mutex
	// pendingDDL: the open transaction changed the structure. Guarded by runMu.
	pendingDDL bool
	// The open transaction: its statements and its start. Guarded by runMu.
	txStatements int
	txStartedAt  int64

	mu      sync.Mutex
	cancel  context.CancelFunc // of the run in progress
	closed  bool
	broken  error
	notices []Notice
	dropped int
	noting  bool // a statement is running: notices are kept
	// exporting: what holds runMu is an export that runs its query again.
	exporting bool

	// stop is closed by Close, to end the watcher.
	stop chan struct{}
}

func newSession(e *Engine, cs *conn.Session, id string) *Session {
	return &Session{engine: e, cs: cs, id: id, stop: make(chan struct{})}
}

// ID identifies the session to the frontend.
func (s *Session) ID() string { return s.id }

// Connection is the saved connection the session is of, and the database it is
// on.
func (s *Session) Connection() (id, database string) {
	return s.cs.ConnectionID().String(), s.cs.Database()
}

func (s *Session) onNotice(_ *pgconn.PgConn, n *pgconn.Notice) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.noting {
		return
	}
	if len(s.notices) >= maxNotices {
		s.dropped++
		return
	}
	s.notices = append(s.notices, Notice{
		Severity: n.Severity, Code: n.Code, Message: n.Message, Detail: n.Detail, Hint: n.Hint,
	})
}

// watch ends the session when the connection service retires it (deleted, new
// password, application closing): the run in progress is cancelled and the
// connection closed once the run is over.
func (s *Session) watch() {
	select {
	case <-s.cs.Done():
		s.mu.Lock()
		if s.broken == nil {
			s.broken = conn.ErrChanged
		}
		if s.cancel != nil {
			s.cancel()
		}
		s.mu.Unlock()
		_ = s.Close(context.Background())
	case <-s.stop:
	}
}

// Close rolls back an open transaction, closes the connection and drops the
// session's results. It waits for a run in progress, which it cancels first.
func (s *Session) Close(ctx context.Context) error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	if s.cancel != nil {
		s.cancel()
	}
	s.mu.Unlock()
	close(s.stop)

	s.runMu.Lock()
	defer s.runMu.Unlock()

	s.mu.Lock()
	broken := s.broken != nil
	s.mu.Unlock()
	if !broken && s.cs.Conn.PgConn().TxStatus() != 'I' {
		rctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		_, _ = s.cs.Conn.Exec(rctx, "ROLLBACK")
		cancel()
	}
	s.engine.forget(s)
	return s.cs.Close(ctx)
}

// start takes the session for one piece of work: a run, an export, a plan or a
// change of rows. The context it returns ends with ctx, or when the session
// closes; release gives the session back.
func (s *Session) start(ctx context.Context) (runCtx context.Context, release func(), err error) {
	if !s.runMu.TryLock() {
		return nil, nil, s.busy()
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.broken != nil {
		s.runMu.Unlock()
		if s.broken != nil {
			return nil, nil, s.broken
		}
		return nil, nil, apperr.New(apperr.CodeNotFound, "This tab was closed.")
	}
	runCtx, cancel := context.WithCancel(ctx)
	s.cancel = cancel
	return runCtx, func() {
		cancel()
		s.mu.Lock()
		s.cancel = nil
		s.mu.Unlock()
		s.runMu.Unlock()
	}, nil
}

// breaks marks the connection as lost: nothing more can run on it.
func (s *Session) breaks(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.broken = apperr.From(err)
}

func (s *Session) busy() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	message := "This tab is still running a query."
	if s.exporting {
		message = "This tab is running its query again for an export. Wait for it, or cancel the export."
	}
	e := apperr.New(apperr.CodeBusy, message)
	e.Retryable = true
	return e
}

// Run runs the statements of the request one after the other on the session's
// connection, and stops at the first that fails (that is in the result, not an
// error). The error is for a run that could not start or that lost the
// connection. Cancelling ctx cancels the statement on the server.
func (s *Session) Run(ctx context.Context, req Request) (*Result, error) {
	if req.Policy != "" && req.Policy != PolicyUser {
		return nil, apperr.New(apperr.CodeValidation, "unknown policy: "+string(req.Policy))
	}
	runCtx, release, err := s.start(ctx)
	if err != nil {
		return nil, err
	}
	defer release()

	stmts := Split(req.SQL)
	for _, st := range stmts {
		if refusesCopy(st.SQL) {
			return nil, apperr.New(apperr.CodeValidation,
				"COPY FROM STDIN and COPY TO STDOUT are not supported here. Use COPY with a file on the server, or INSERT.")
		}
	}

	if !req.Confirmed {
		if e := s.needsConfirm(stmts); e != nil {
			return nil, e
		}
	}

	// The rows of a statement that ran with others stay read-only: what came
	// after it may have changed them.
	editReason := reasonNotOneRun
	if len(stmts) == 1 {
		editReason = ""
		if !readsOneTable(stmts[0].SQL) {
			editReason = reasonNotSimple
		}
	}

	started := time.Now()
	res := &Result{Statements: []StatementResult{}}
	for i, st := range stmts {
		wasIdle := s.cs.Conn.PgConn().TxStatus() == 'I'
		out, err := s.runStatement(runCtx, i, st, editReason == "")
		if err != nil {
			s.breaks(err)
			return nil, err
		}
		if out.Set != nil {
			s.addEdit(runCtx, out.Set, editReason)
			if len(stmts) == 1 {
				s.markFilterable(runCtx, out.Set, st.SQL)
			}
		}
		s.followTx(wasIdle, &out)
		res.Statements = append(res.Statements, out)
		if s.committedDDL(st, out) {
			res.SchemaChanged = true
		}
		if out.Error != nil {
			res.Skipped = len(stmts) - i - 1
			break
		}
	}
	res.DurationMs = ms(time.Since(started))
	res.TxStatus = txStatus(s.cs.Conn.PgConn().TxStatus())
	res.TxStatements, res.TxStartedAt = s.txStatements, s.txStartedAt
	return res, nil
}

// addEdit says in the set what can be changed in it, and keeps what a change
// needs. reason is why nothing can be, if that is known already.
func (s *Session) addEdit(ctx context.Context, set *ResultSet, reason string) {
	// Not in the user's transaction, which a failure here would break, and in
	// which changes could not be applied anyway.
	if reason == "" && s.cs.Conn.PgConn().TxStatus() != 'I' {
		reason = "Rows read inside a transaction cannot be edited. Commit or roll back, then run the query again."
	}
	edit, info := readOnly(reason)
	if reason == "" {
		var err error
		edit, info, err = resolveEdit(ctx, s.cs.Conn, set.Columns)
		if err != nil {
			// The rows are fine all the same. A lost connection shows at the
			// next run.
			slog.Warn("could not tell whether a result can be edited", "err", err)
			edit, info = readOnly("Could not check whether these rows can be edited. Run the query again.")
		}
	}
	set.Edit = &edit
	s.engine.results.setEdit(set.ID, info)
}

// needsConfirm is the question to ask before the statements run, or nil. A
// production connection asks about everything that is not a read, and says why
// the bulk ones are worse.
func (s *Session) needsConfirm(stmts []Statement) error {
	dangers := Dangers(stmts)
	code, message := apperr.CodeConfirmRequired, "This script changes or removes data in bulk."
	if s.cs.Production {
		if writes := NotReads(stmts); len(writes) > 0 {
			code, message = apperr.CodeConfirmProduction, "This script writes to a production database."
			listed := map[int]bool{}
			for _, d := range dangers {
				listed[d.Index] = true
			}
			for _, w := range writes {
				if !listed[w.Index] {
					dangers = append(dangers, w)
				}
			}
			slices.SortStableFunc(dangers, func(a, b Danger) int { return a.Index - b.Index })
		}
	}
	if len(dangers) == 0 {
		return nil
	}
	e := apperr.New(code, message)
	e.Detail = confirmDetail(dangers)
	return e
}

// followTx keeps count of the open transaction through the statement just run,
// which found the session idle or not.
func (s *Session) followTx(wasIdle bool, out *StatementResult) {
	idle := s.cs.Conn.PgConn().TxStatus() == 'I'
	switch {
	case idle:
		s.txStatements, s.txStartedAt = 0, 0
	// COMMIT AND CHAIN ends one transaction and begins the next.
	case wasIdle || out.Command == "COMMIT":
		s.txStatements, s.txStartedAt = 0, time.Now().UnixMilli()
		out.TxBegan = true
	case out.Error == nil:
		s.txStatements++
	}
}

// committedDDL follows the structure changes of the session through its
// transactions, and says whether this statement made one visible to others.
func (s *Session) committedDDL(st Statement, out StatementResult) bool {
	ok := out.Error == nil
	if ok && changesSchema(st.SQL) {
		s.pendingDDL = true
	}
	idle := s.cs.Conn.PgConn().TxStatus() == 'I'
	// COMMIT AND CHAIN commits and is not idle. A COMMIT of a failed
	// transaction answers ROLLBACK.
	if s.pendingDDL && ok && (out.Command == "COMMIT" || idle && out.Command != "ROLLBACK") {
		s.pendingDDL = false
		return true
	}
	if idle {
		s.pendingDDL = false
	}
	return false
}

func ms(d time.Duration) float64 { return float64(d.Microseconds()) / 1000 }

// runStatement runs one statement. A returned error means the connection is
// lost; an error of the statement itself is in the result. With hash, the rows
// are kept with the hashes that editing them needs.
func (s *Session) runStatement(ctx context.Context, index int, st Statement, hash bool) (StatementResult, error) {
	out := StatementResult{Index: index, Start: st.Start, End: st.End}
	// Cancelled before this one, or between two: it is not sent, and the
	// connection is fine.
	if ctx.Err() != nil {
		out.Error = &StatementError{Code: apperr.CodeCancelled, Message: "Cancelled before it was sent.", Position: -1}
		return out, nil
	}

	s.mu.Lock()
	s.notices, s.dropped, s.noting = nil, 0, true
	s.mu.Unlock()
	started := time.Now()

	rows, err := s.cs.Conn.Query(ctx, st.SQL)
	if err == nil {
		out.Set, err = s.readRows(rows, st.SQL, hash)
		if err == nil {
			tag := rows.CommandTag()
			out.Command = command(tag.String())
			out.RowsAffected = tag.RowsAffected()
		}
	}
	out.DurationMs = ms(time.Since(started))

	s.mu.Lock()
	s.noting = false
	out.Notices = s.notices
	s.notices = nil
	s.mu.Unlock()

	if err != nil {
		var pg *pgconn.PgError
		// A server that ends the connection (a terminated backend, a shutdown)
		// answers with an error too, but nothing can run on it any more.
		if !errors.As(err, &pg) || s.cs.Conn.IsClosed() {
			return out, err
		}
		out.Error = statementError(pg, st)
	}
	return out, nil
}

// readRows reads the rows of a statement that returns some, keeps up to the caps
// and returns the set. The rest are read and dropped, so that the command tag is
// right and the connection is ready for the next statement.
func (s *Session) readRows(rows pgx.Rows, sql string, hash bool) (*ResultSet, error) {
	defer rows.Close()

	fds := rows.FieldDescriptions()
	if len(fds) == 0 {
		rows.Close()
		return nil, rows.Err()
	}

	columns := s.columns(fds)
	set := &ResultSet{ID: uuid.NewString(), Columns: columns, Rows: [][]any{}}

	fill := s.engine.results.fill(s.id)
	full := false
	for rows.Next() {
		if full {
			continue
		}
		if len(fill.rows) >= MaxRows {
			set.Truncated, set.TruncatedBy, full = true, "rows", true
			continue
		}
		values, err := rows.Values()
		if err != nil {
			fill.discard()
			return nil, err
		}
		size := int64(perRow)
		var hashes []uint64
		for i, raw := range rows.RawValues() {
			size += int64(len(raw)) + perValue
			if hash {
				size += hashSize
				hashes = append(hashes, hashCell(columns[i].TypeOID, fds[i].Format, raw))
			}
		}
		row := make([]any, len(values))
		for i, v := range values {
			row[i] = Convert(columns[i].TypeOID, v)
		}
		if !fill.add(row, size, hashes...) {
			set.Truncated, set.TruncatedBy, full = true, "memory", true
		}
	}
	if err := rows.Err(); err != nil {
		fill.discard()
		return nil, err
	}

	set.RowCount = len(fill.rows)
	first := fill.rows
	if len(first) > FirstPage {
		first = first[:FirstPage]
	}
	set.Rows = first
	if set.Truncated && isRead(tokens(sql)) {
		set.Rerunnable, fill.sql = true, sql
	}
	fill.put(set.ID, set.Columns...)
	return set, nil
}

func (s *Session) columns(fds []pgconn.FieldDescription) []Column {
	types := s.cs.Conn.TypeMap()
	columns := make([]Column, len(fds))
	for i, fd := range fds {
		columns[i] = Column{Name: fd.Name, TypeOID: fd.DataTypeOID, TableOID: fd.TableOID, attnum: int16(fd.TableAttributeNumber)}
		if t, ok := types.TypeForOID(fd.DataTypeOID); ok {
			columns[i].TypeName = t.Name
		}
	}
	return columns
}

func command(tag string) string {
	for i := 0; i < len(tag); i++ {
		if tag[i] == ' ' {
			return tag[:i]
		}
	}
	return tag
}

// statementError converts a server error, mapping its position (in characters,
// from 1, inside the statement) to a byte offset in the script.
func statementError(pg *pgconn.PgError, st Statement) *StatementError {
	e := &StatementError{
		Code:     apperr.From(pg).Code,
		SQLState: pg.Code,
		Message:  pg.Message,
		Detail:   pg.Detail,
		Hint:     pg.Hint,
		Position: -1,
	}
	if pg.Position > 0 {
		offset := 0
		for n := int32(1); n < pg.Position && offset < len(st.SQL); n++ {
			_, size := utf8.DecodeRuneInString(st.SQL[offset:])
			offset += size
		}
		e.Position = st.Start + offset
	}
	return e
}
