package query

import (
	"bufio"
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"pureSQL/internal/apperr"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// A result set written to a file: the rows that were kept, or every row the
// query has, by running it again.

// ExportSpec is what to write, and how.
type ExportSpec struct {
	ResultID string `json:"resultId"`
	// Format is "csv", "json" or "insert".
	Format string `json:"format"`
	// Table is the name the INSERTs write to, as SQL.
	Table string `json:"table"`
	// Column and Desc are the sort on screen, column -1 for none, and Spans the
	// rows selected in that order, none for every row kept.
	Column int    `json:"column"`
	Desc   bool   `json:"desc"`
	Spans  []Span `json:"spans"`
	// AllRows runs the query again, read-only, for the rows that were not kept.
	// They come in the order of the server: the sort and the spans are not used.
	AllRows bool `json:"allRows"`
	// Header and NullWord are for CSV: the names of the columns first, and NULL
	// as that word and not as nothing.
	Header   bool `json:"header"`
	NullWord bool `json:"nullWord"`
}

func (s ExportSpec) encoding() encoding {
	return encoding{table: s.Table, header: s.Header, nullWord: s.NullWord}
}

// ExportProgress is how far an export is.
type ExportProgress struct {
	Rows int64 `json:"rows"`
	// Total is 0 when it is not known, for a query that runs again.
	Total int64 `json:"total"`
	Bytes int64 `json:"bytes"`
	// Cut counts the bytea values too long to have been kept whole.
	Cut int `json:"cut"`
}

const (
	exportReportEvery = 100 * time.Millisecond

	previewRows  = 3
	previewBytes = 2048
)

// Export writes a result to the file at path, which it replaces only once all
// of it is written: a failed or cancelled export leaves nothing behind. report
// is called every 100 ms or so, and once at the end.
func (e *Engine) Export(ctx context.Context, spec ExportSpec, path string, report func(ExportProgress)) error {
	err := e.export(ctx, spec, path, report)
	if err != nil && ctx.Err() != nil {
		// Whatever the cancel broke first.
		return apperr.New(apperr.CodeCancelled, "The export was cancelled.")
	}
	return err
}

func (e *Engine) export(ctx context.Context, spec ExportSpec, path string, report func(ExportProgress)) error {
	if spec.AllRows {
		return e.exportAgain(ctx, spec, path, report)
	}

	c, err := e.results.choose(spec.ResultID, spec.Column, spec.Desc, spec.Spans)
	if err != nil {
		return err
	}
	at := 0
	next := func() ([]any, error) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if at == c.len() {
			return nil, io.EOF
		}
		at++
		return c.row(at - 1), nil
	}
	return writeRows(spec, path, c.columns, int64(c.len()), next, report)
}

// exportAgain runs the statement of the result again and writes every row.
func (e *Engine) exportAgain(ctx context.Context, spec ExportSpec, path string, report func(ExportProgress)) error {
	sql, session, err := e.results.statement(spec.ResultID)
	if err != nil {
		return err
	}
	if sql == "" {
		return apperr.New(apperr.CodeValidation, "This query cannot be run again for an export.")
	}
	s, ok := e.Session(session)
	if !ok {
		return apperr.New(apperr.CodeNotFound, "This tab was closed.")
	}

	return s.readAgain(ctx, sql, func(rows pgx.Rows) error {
		columns := s.columns(rows.FieldDescriptions())
		next := func() ([]any, error) {
			if !rows.Next() {
				if err := rows.Err(); err != nil {
					return nil, err
				}
				return nil, io.EOF
			}
			values, err := rows.Values()
			if err != nil {
				return nil, err
			}
			for i, v := range values {
				values[i] = convert(columns[i].TypeOID, v, 0)
			}
			return values, nil
		}
		return writeRows(spec, path, columns, 0, next, report)
	})
}

// readAgain runs a statement in a read-only transaction of the session, which
// must have none open, and rolls it back. The session is busy until it returns.
func (s *Session) readAgain(ctx context.Context, sql string, read func(pgx.Rows) error) error {
	runCtx, release, err := s.begin(ctx)
	if err != nil {
		return err
	}
	defer release()
	defer s.markExporting()()

	if s.cs.Conn.PgConn().TxStatus() != 'I' {
		return apperr.New(apperr.CodeValidation, "This tab has a transaction open. Commit it or roll it back first.")
	}
	defer s.endRead()
	if _, err := s.cs.Conn.Exec(runCtx, "BEGIN READ ONLY"); err != nil {
		return readError(runCtx, err)
	}

	// When the file fails, the rows left are cancelled and not all read.
	queryCtx, stop := context.WithCancel(runCtx)
	defer stop()
	rows, err := s.cs.Conn.Query(queryCtx, sql)
	if err != nil {
		return readError(runCtx, err)
	}
	if err := read(rows); err != nil {
		stop()
		rows.Close()
		return readError(runCtx, err)
	}
	return nil
}

func (s *Session) markExporting() (undo func()) {
	set := func(on bool) {
		s.mu.Lock()
		s.exporting = on
		s.mu.Unlock()
	}
	set(true)
	return func() { set(false) }
}

// readError tells a cancel by the user, or by the tab closing, from one by the
// server: a statement timeout has the same SQLSTATE.
func readError(ctx context.Context, err error) error {
	if ctx.Err() != nil {
		return apperr.New(apperr.CodeCancelled, "The export was cancelled.")
	}
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "57014" {
		return apperr.New(apperr.CodeInternal, "The server stopped the query: "+pg.Message)
	}
	return err
}

// endRead rolls back what readAgain began. A session that cannot do it is lost,
// which the next run reports.
func (s *Session) endRead() {
	// Not the context of the export, which may be cancelled.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	pg := s.cs.Conn.PgConn()
	// Twice: a cancel that comes late can hit the ROLLBACK.
	for range 2 {
		if pg.IsClosed() || pg.TxStatus() == 'I' {
			break
		}
		_, _ = s.cs.Conn.Exec(ctx, "ROLLBACK")
	}
	if !pg.IsClosed() && pg.TxStatus() == 'I' {
		return
	}
	_ = s.cs.Conn.Close(ctx)
	s.mu.Lock()
	if s.broken == nil {
		s.broken = apperr.New(apperr.CodeConnRefused, "The connection was lost during an export.")
	}
	s.mu.Unlock()
}

// writeRows writes the rows next gives, until io.EOF, to a file.
func writeRows(spec ExportSpec, path string, columns []Column, total int64, next func() ([]any, error), report func(ExportProgress)) error {
	w := &textWriter{}
	enc, err := newEncoder(w, spec.Format, columns, spec.encoding())
	if err != nil {
		return err
	}
	done := ExportProgress{Total: total}
	last := time.Now()
	err = replaceFile(path, func(f io.Writer) error {
		w.w = f
		enc.begin()
		for w.err == nil {
			row, err := next()
			if errors.Is(err, io.EOF) {
				enc.end()
				break
			}
			if err != nil {
				return err
			}
			enc.row(row)
			done.Rows++
			done.Bytes = w.bytes
			done.Cut += cutValues(row, columns)
			if time.Since(last) >= exportReportEvery {
				report(done)
				last = time.Now()
			}
		}
		return fileError(w.err)
	})
	if err != nil {
		return err
	}
	done.Bytes = w.bytes
	report(done)
	return nil
}

// replaceFile gives write a new file next to path, and moves it to path once it
// is complete. If anything fails it is deleted, and a file already at path stays
// as it was.
func replaceFile(path string, write func(io.Writer) error) (err error) {
	// Through a link, so that what it points to is replaced and not the link.
	if target, err := filepath.EvalSymlinks(path); err == nil {
		path = target
	}
	existing, statErr := os.Stat(path)
	if statErr == nil && !existing.Mode().IsRegular() {
		return apperr.New(apperr.CodeValidation, "That is not a file that can be replaced.")
	}

	mode := fs.FileMode(0o666)
	if statErr == nil {
		mode = existing.Mode().Perm()
	}
	partial := partialName(path)
	f, err := os.OpenFile(partial, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return fileError(err)
	}
	defer func() {
		if err != nil {
			_ = f.Close()
			_ = os.Remove(partial)
		}
	}()
	if statErr == nil {
		// What the umask took away. Not every disk has permissions.
		_ = f.Chmod(mode)
	}

	buffer := bufio.NewWriterSize(f, 1<<16)
	if err := write(buffer); err != nil {
		return err
	}
	if err := buffer.Flush(); err != nil {
		return fileError(err)
	}
	if err := f.Sync(); err != nil {
		return fileError(err)
	}
	if err := f.Close(); err != nil {
		return fileError(err)
	}
	return fileError(os.Rename(partial, path))
}

// partialName is a hidden name in the same folder, so that the move at the end
// stays on one disk.
func partialName(path string) string {
	name := filepath.Base(path)
	// A file name has 255 bytes at most, and the rest of this one takes 46.
	if len(name) > 200 {
		name = strings.ToValidUTF8(name[:200], "")
	}
	return filepath.Join(filepath.Dir(path), "."+name+"."+uuid.NewString()+".partial")
}

// fileError says why the file failed, without the name of the partial file,
// which means nothing to the user.
func fileError(err error) error {
	if err == nil {
		return nil
	}
	reason := err
	var path *fs.PathError
	var link *os.LinkError
	switch {
	case errors.As(err, &path):
		reason = path.Err
	case errors.As(err, &link):
		reason = link.Err
	}
	return apperr.New(apperr.CodeInternal, "The file could not be written: "+reason.Error()+".")
}

// ExportPreview is the start of what Export would write: the first rows, and no
// more than 2 KB. It does not run the query again: with AllRows it shows the
// first rows kept, which may not be the first the second time.
func (e *Engine) ExportPreview(spec ExportSpec) (string, error) {
	if spec.AllRows {
		spec.Column, spec.Spans = noColumn, nil
	}
	c, err := e.results.choose(spec.ResultID, spec.Column, spec.Desc, spec.Spans)
	if err != nil {
		return "", err
	}

	out := &headWriter{}
	enc, err := newEncoder(&textWriter{w: out}, spec.Format, c.columns, spec.encoding())
	if err != nil {
		return "", err
	}
	enc.begin()
	for i := range min(c.len(), previewRows) {
		enc.row(c.row(i))
	}
	enc.end()
	if out.cut {
		return strings.ToValidUTF8(out.b.String(), "") + "…", nil
	}
	return out.b.String(), nil
}

// headWriter keeps the first previewBytes of what is written to it.
type headWriter struct {
	b   strings.Builder
	cut bool
}

func (h *headWriter) Write(p []byte) (int, error) {
	if room := previewBytes - h.b.Len(); len(p) > room {
		h.b.Write(p[:room])
		h.cut = true
		return room, io.ErrShortWrite
	}
	return h.b.Write(p)
}
