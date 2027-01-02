package csvimport

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"pureSQL/internal/apperr"
	"pureSQL/internal/conn"

	"github.com/jackc/pgx/v5/pgconn"
)

const (
	reportEvery = 100 * time.Millisecond
	// commitTimeout is how long the server may take to answer COMMIT, where the
	// deferred constraints are checked. Giving up leaves the outcome open.
	commitTimeout   = 10 * time.Minute
	rollbackTimeout = 5 * time.Second
	// shownValue is how much of a value an error shows, in characters.
	shownValue = 60
	shownError = 300
)

// Service imports files into the tables of the saved connections.
type Service struct {
	conns *conn.Service
}

// New returns a service for the connections of conns.
func New(conns *conn.Service) *Service { return &Service{conns: conns} }

// Spec is an import.
type Spec struct {
	Target  Target  `json:"target"`
	Options Options `json:"options"`
	// Columns has the column of the table for each column of the file, empty for
	// one that is left out.
	Columns []string `json:"columns"`
	// Confirmed says the user agreed to write to production.
	Confirmed bool `json:"confirmed"`
}

// Progress is how far an import is. The last one has its outcome.
type Progress struct {
	Rows int64 `json:"rows"`
	// Bytes of Total have been read from the file.
	Bytes int64 `json:"bytes"`
	Total int64 `json:"total"`
	// Finishing: all rows are sent, and the server checks and saves them.
	Finishing bool `json:"finishing"`
	// LeftOut counts the rows the table did not take, because of a trigger.
	LeftOut int64 `json:"leftOut"`
}

// columns checks the columns chosen, and returns those to write with the place
// of each in the file.
func (s Spec) columns() (names []string, from []int, err error) {
	for i, name := range s.Columns {
		if name == "" {
			continue
		}
		if slices.Contains(names, name) {
			return nil, nil, invalid(fmt.Sprintf("Two columns of the file go into %s.", name))
		}
		names, from = append(names, name), append(from, i)
	}
	if len(names) == 0 {
		return nil, nil, invalid("No column of the file goes into the table.")
	}
	return names, from, nil
}

// Import copies a file into a table in one transaction. Any error means that
// nothing was written, unless its message says otherwise. A production
// connection answers CONFIRM_PRODUCTION until spec.Confirmed is set.
func (s *Service) Import(ctx context.Context, spec Spec, file File, report func(Progress)) error {
	if err := spec.Options.check(); err != nil {
		return err
	}
	names, from, err := spec.columns()
	if err != nil {
		return err
	}
	c, err := s.conns.Resolve(ctx, spec.Target.ConnectionUUID)
	if err != nil {
		return err
	}
	if c.ReadOnly {
		return invalid(msgReadOnly)
	}
	if c.Production && !spec.Confirmed {
		return confirmProduction(spec, names)
	}
	f, err := file.open()
	if err != nil {
		return err
	}
	defer f.Close()

	// Its own session: a tab can hold a transaction, and has settings.
	session, err := s.conns.OpenSession(ctx, spec.Target.ConnectionUUID, spec.Target.Database, nil)
	if err != nil {
		if ctx.Err() != nil {
			return cancelled()
		}
		return err
	}
	defer func() {
		cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), rollbackTimeout)
		defer cancel()
		_ = session.Close(cctx)
	}()
	// The settings can have changed since they were read above.
	if session.Production && !spec.Confirmed {
		return confirmProduction(spec, names)
	}

	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		select {
		case <-session.Done():
			cancel()
		case <-runCtx.Done():
		}
	}()

	src := newSource(runCtx, f, file.Size, spec, from, report)
	err = write(runCtx, session, spec, names, src)
	if err == nil {
		return nil
	}
	return s.explain(ctx, runCtx, session, err, spec, names, from, f)
}

func confirmProduction(spec Spec, names []string) error {
	e := apperr.New(apperr.CodeConfirmProduction, "This writes to a production database.")
	e.Detail = copySQL(spec.Target, names)
	return e
}

func cancelled() error {
	return apperr.New(apperr.CodeCancelled, "The import was cancelled. Nothing was written.")
}

// write runs the whole transaction.
func write(ctx context.Context, session *conn.Session, spec Spec, names []string, src *source) error {
	db := session.Conn
	// Before the transaction, whose path must stay as it is. If the table changes
	// in between, COPY still refuses a column that is gone or generated.
	table, err := readTable(ctx, db, spec.Target)
	if err != nil {
		return err
	}
	if table.Refusal != "" {
		return invalid(table.Refusal)
	}
	for _, name := range names {
		i := slices.IndexFunc(table.Columns, func(c TableColumn) bool { return c.Name == name })
		if i < 0 {
			return invalid(fmt.Sprintf("The table has no column %s any more. Choose the table again.", name))
		}
		if why := table.Columns[i].Excluded; why != "" {
			return invalid(fmt.Sprintf("The column %s cannot be imported. %s", name, why))
		}
	}

	// Not READ WRITE, which would let a read-only connection write.
	if _, err := db.Exec(ctx, "BEGIN ISOLATION LEVEL READ COMMITTED"); err != nil {
		return err
	}
	// A large file takes as long as it takes. Asked of pg_settings because not
	// every version has both. The names are qualified instead of the path pinned
	// (see pinPath): the triggers of the table must run with the user's path.
	if _, err := db.Exec(ctx, `SELECT pg_catalog.set_config(name, '0', true) FROM pg_catalog.pg_settings
		WHERE name OPERATOR(pg_catalog.=) 'statement_timeout' OR name OPERATOR(pg_catalog.=) 'transaction_timeout'`); err != nil {
		return err
	}
	tag, err := db.PgConn().CopyFrom(ctx, src, copySQL(spec.Target, names))
	if failed := src.close(); failed != nil {
		// The server only heard that the file failed. An error of its own is
		// about a line before that.
		var pgErr *pgconn.PgError
		if err == nil || !errors.As(err, &pgErr) || pgErr.Code == "57014" {
			return failed
		}
	}
	if err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := commit(ctx, session); err != nil {
		return err
	}

	done := src.progress
	done.Finishing = true
	done.LeftOut = done.Rows - tag.RowsAffected()
	done.Rows = tag.RowsAffected()
	src.report(done)
	return nil
}

// commit ends the transaction. A deferred constraint can still refuse it.
func commit(ctx context.Context, session *conn.Session) error {
	// A cancel now would leave the outcome open, so it is too late for one.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), commitTimeout)
	defer cancel()

	tag, err := session.Conn.Exec(ctx, "COMMIT")
	var pgErr *pgconn.PgError
	switch {
	case err == nil && tag.String() == "COMMIT":
		return nil
	case err == nil:
		return apperr.New(apperr.CodeInternal, "The database rolled the import back. Nothing was written.")
	case errors.As(err, &pgErr) && !session.Conn.IsClosed():
		return err
	}
	return apperr.New(apperr.CodeConnRefused,
		"The connection was lost while the rows were being saved, so they may have been saved. Look at the table before you import again.")
}

// explain makes of an error what the user needs to find the cause in the file.
func (s *Service) explain(ctx, runCtx context.Context, session *conn.Session, cause error, spec Spec, names []string, from []int, f *os.File) error {
	var known *apperr.Error
	if errors.As(cause, &known) {
		return known
	}
	if ctx.Err() != nil {
		return cancelled()
	}
	if runCtx.Err() != nil {
		return apperr.New(apperr.CodeConnRefused, "This connection was changed or removed. Nothing was written.")
	}
	var pg *pgconn.PgError
	if !errors.As(cause, &pg) || session.Conn.IsClosed() {
		e := apperr.New(apperr.CodeConnRefused, "The connection was lost. Nothing was written.")
		e.Detail = shorten(cause.Error(), shownError)
		e.Retryable = true
		return e
	}

	e := apperr.From(pg)
	out := apperr.New(e.Code, sentence(pg.Message))
	out.Detail, out.Retryable = shorten(e.Detail, shownError), e.Retryable
	number, column := place(pg, spec.Target.Table, names)
	if number == 0 {
		return out
	}
	// The server counts records, and the user lines: they differ once a value has
	// a line break. The file is read again up to there, which needs no memory for
	// the lines that are fine.
	line, value, ok := find(ctx, f, spec.Options, number, fileColumn(names, from, column))
	if !ok {
		return out
	}
	where := fmt.Sprintf("Line %d", line)
	if column != "" {
		where += ", column " + column
	}
	out.Message = where + ": " + sentence(pg.Message)
	// Most messages quote it.
	if value != "" && !strings.Contains(oneLine(pg.Message), oneLine(value)) {
		out.Message += fmt.Sprintf(" The value is \"%s\".", oneLine(shorten(value, shownValue)))
	}
	return out
}

func fileColumn(names []string, from []int, column string) int {
	if i := slices.Index(names, column); i >= 0 {
		return from[i]
	}
	return -1
}

func sentence(s string) string {
	s = oneLine(shorten(s, shownError))
	if s != "" && !strings.HasSuffix(s, ".") && !strings.HasSuffix(s, "…") {
		s += "."
	}
	return s
}

func oneLine(s string) string { return strings.Join(strings.Fields(s), " ") }

// place reads the record and the column from the context of an error of COPY:
// COPY orders, line 3, column total: "abc". The server can write it in another
// language, where the name of the table and the order are still the same.
func place(pg *pgconn.PgError, table string, names []string) (number int64, column string) {
	column = pg.ColumnName
	at := strings.LastIndex(pg.Where, "COPY "+table+",")
	if at < 0 && strings.Contains(pg.Where, "COPY") {
		at = strings.LastIndex(pg.Where, table)
	}
	if at < 0 {
		return 0, column
	}
	rest := pg.Where[at:]
	rest = rest[strings.Index(rest, table)+len(table):]
	start := strings.IndexFunc(rest, unicode.IsDigit)
	if start < 0 {
		return 0, column
	}
	rest = rest[start:]
	end := strings.IndexFunc(rest, func(r rune) bool { return !unicode.IsDigit(r) })
	if end < 0 {
		end = len(rest)
	}
	number, _ = strconv.ParseInt(rest[:end], 10, 64)
	if column != "" {
		return number, column
	}
	if named, ok := strings.CutPrefix(rest[end:], ", column "); ok {
		for _, name := range names {
			// The longest that fits: one name can be the start of another.
			after, ok := strings.CutPrefix(named, name)
			if ok && (after == "" || after[0] == ':' || after[0] == '\n') && len(name) > len(column) {
				column = name
			}
		}
	}
	return number, column
}

// find reads the file again to a row, from 1, and returns its line and the value
// of a column.
func find(ctx context.Context, f *os.File, o Options, number int64, column int) (line int, value string, ok bool) {
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, "", false
	}
	r := newReader(f, o)
	if o.Header {
		number++
	}
	for i := int64(1); ; i++ {
		rec, err := r.next()
		if err != nil || ctx.Err() != nil {
			return 0, "", false
		}
		if i < number {
			continue
		}
		if column >= 0 && column < rec.len() {
			value = string(rec.field(column).Text)
		}
		return rec.line, value, true
	}
}

// source is the file as COPY wants it: a line for each row, tabs between the
// values, \N for NULL. The connection reads it from another goroutine, which can
// outlive the COPY when the server gives up, so close waits for it.
type source struct {
	ctx    context.Context
	r      *reader
	o      Options
	width  int   // of the file, as the columns were chosen
	from   []int // the column of the file for each one written
	report func(Progress)

	mu       sync.Mutex // guards the fields below
	out      bytes.Buffer
	progress Progress
	read     *counter
	header   bool // still to be left out
	last     time.Time
	err      error // the first, io.EOF at the end of the file
}

func newSource(ctx context.Context, f io.Reader, size int64, spec Spec, from []int, report func(Progress)) *source {
	o := spec.Options
	read := &counter{r: f}
	return &source{
		ctx: ctx, r: newReader(read, o), o: o, width: len(spec.Columns), from: from, report: report,
		progress: Progress{Total: size}, read: read, header: o.Header, last: time.Now(),
	}
}

func (s *source) Read(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.out.Len() == 0 {
		s.fill(len(p))
	}
	if s.out.Len() == 0 {
		return 0, s.err
	}
	return s.out.Read(p)
}

// fill encodes rows until there are about n bytes of them.
func (s *source) fill(n int) {
	if s.err != nil {
		return
	}
	s.err = s.ctx.Err()
	for s.err == nil && s.out.Len() < n {
		rec, err := s.r.next()
		switch {
		case err != nil:
			s.err = err
		case s.header:
			s.header = false
		default:
			s.add(rec)
		}
	}
	s.progress.Bytes = min(s.read.n, s.progress.Total)
	if s.err == io.EOF {
		s.progress.Finishing = true
		s.report(s.progress)
	} else if s.err == nil && time.Since(s.last) >= reportEvery {
		s.report(s.progress)
		s.last = time.Now()
	}
}

func (s *source) add(rec record) {
	if rec.len() != s.width {
		s.err = invalid("The file does not have the columns that were chosen. Choose it again.")
		return
	}
	for i, column := range s.from {
		if i > 0 {
			s.out.WriteByte('\t')
		}
		if f := rec.field(column); s.o.isNull(f) {
			s.out.WriteString(`\N`)
		} else {
			escape(&s.out, f.Text)
		}
	}
	s.out.WriteByte('\n')
	s.progress.Rows++
}

// escape writes a value in the text format of COPY.
func escape(out *bytes.Buffer, text []byte) {
	for {
		i := bytes.IndexAny(text, "\\\t\n\r")
		if i < 0 {
			out.Write(text)
			return
		}
		out.Write(text[:i])
		out.WriteByte('\\')
		switch text[i] {
		case '\t':
			out.WriteByte('t')
		case '\n':
			out.WriteByte('n')
		case '\r':
			out.WriteByte('r')
		default:
			out.WriteByte('\\')
		}
		text = text[i+1:]
	}
}

// close stops the reading and returns what was wrong with the file, if anything
// was. Nothing is read or reported after it.
func (s *source) close() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	failed := s.err
	s.err = errors.New("closed")
	s.out.Reset()
	if failed == io.EOF {
		return nil
	}
	return failed
}

// counter counts the bytes read from the file.
type counter struct {
	r io.Reader
	n int64
}

func (c *counter) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n += int64(n)
	return n, err
}
