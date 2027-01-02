package query

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"pureSQL/internal/apperr"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	// lockTimeout is how long a change waits for a row someone else is changing.
	lockTimeout = "5s"
	// commitTimeout is how long the server may take to answer COMMIT.
	commitTimeout = 30 * time.Second
	// rollbackTimeout is the same for ROLLBACK.
	rollbackTimeout = 5 * time.Second
)

// What the user reads when a change set was not applied.
const (
	msgOpenTx       = "This tab has an open transaction. Commit or roll it back first, then apply the changes."
	msgRowChanged   = "Someone else changed this row. Nothing was written."
	msgRowGone      = "This row is no longer there. Nothing was written."
	msgTableChanged = "The table was changed since these rows were read. Nothing was written. Run the query again."
	msgLocked       = "Another session is changing this row, and did not finish in time. Nothing was written. Try again."
	msgLostBefore   = "The connection was lost before the changes were saved. Nothing was written."
	msgUnknown      = "Could not tell whether the changes were saved."
)

// ApplyResult is the outcome of a change set: all of it was written, or nothing
// was and Failed says why.
type ApplyResult struct {
	Applied  bool `json:"applied"`
	Updated  int  `json:"updated"`
	Deleted  int  `json:"deleted"`
	Inserted int  `json:"inserted"`
	// Added names the new rows, for Locate to find them when the query has run
	// again. It is shorter than Inserted when the database did not say their keys.
	Added      []string     `json:"added,omitempty"`
	Failed     *ApplyFailed `json:"failed,omitempty"`
	DurationMs float64      `json:"durationMs"`
}

// ApplyFailed is why a change set was not applied.
type ApplyFailed struct {
	// Index is the change that failed in the change set, -1 when it is not about
	// one of them.
	Index   int    `json:"index"`
	Code    string `json:"code"`
	Message string `json:"message"`
	Detail  string `json:"detail,omitempty"`
}

// Apply writes a change set in one transaction, or nothing of it. Each row is
// found by its key and locked, and what the user saw of it is compared with what
// it holds now. confirmed says the user agreed to write to production.
//
// The error is for a change set that was refused before it started, or for a
// connection that was lost. Everything else is in the result.
func (s *Session) Apply(ctx context.Context, set ChangeSet, confirmed bool) (*ApplyResult, error) {
	ctx, done, err := s.start(ctx)
	if err != nil {
		return nil, err
	}
	defer done()

	// Inside the user's transaction "applied" would not be true yet.
	if s.cs.Conn.PgConn().TxStatus() != 'I' {
		return nil, apperr.New(apperr.CodeValidation, msgOpenTx)
	}
	plans, err := s.plan(set, nil)
	if err != nil {
		return nil, err
	}
	if s.cs.Production && !confirmed {
		e := apperr.New(apperr.CodeConfirmProduction, "This writes to a production database.")
		e.Detail = review(plans).SQL
		return nil, e
	}

	started := time.Now()
	out := &ApplyResult{}
	added, index, err := s.write(ctx, set, plans)
	if err != nil {
		out.Failed, err = s.giveUp(ctx, index, err)
	} else {
		out.Failed, err = s.commit(ctx)
	}
	out.DurationMs = ms(time.Since(started))
	if err != nil {
		s.breaks(err)
		return nil, err
	}
	if out.Failed != nil {
		return out, nil
	}
	out.Applied, out.Added = true, added
	for _, p := range plans {
		switch p.Kind {
		case ChangeDelete:
			out.Deleted++
		case ChangeInsert:
			out.Inserted++
		default:
			out.Updated++
		}
	}
	return out, nil
}

// write opens the transaction and makes the changes in it, and returns the names
// of the rows it added. With an error comes the change it is about, -1 for none.
func (s *Session) write(ctx context.Context, set ChangeSet, plans []planned) ([]string, int, error) {
	// Not READ WRITE, which would let a read-only connection write.
	for _, sql := range []string{
		"BEGIN ISOLATION LEVEL READ COMMITTED",
		"SET LOCAL lock_timeout = '" + lockTimeout + "'",
	} {
		if _, err := s.cs.Conn.Exec(ctx, sql); err != nil {
			return nil, -1, err
		}
	}

	// The tables may have changed since the rows were read.
	infos := map[string]*editInfo{}
	for _, p := range plans {
		if infos[p.ResultID] != nil {
			continue
		}
		// A role that may only add rows may not lock them.
		onlyNew := !slices.ContainsFunc(plans, func(o planned) bool { return o.ResultID == p.ResultID && o.Kind != ChangeInsert })
		info, err := s.pinTable(ctx, p, onlyNew)
		if err != nil {
			return nil, p.index, err
		}
		infos[p.ResultID] = info
	}
	plans, err := s.plan(set, func(id string, _ *editInfo) (*editInfo, error) { return infos[id], nil })
	if err != nil {
		return nil, -1, err
	}

	// Every row is locked and compared before the first is written, so that a
	// trigger's work on a later row is not taken for someone else's.
	for i := range plans {
		if plans[i].Kind == ChangeInsert {
			continue
		}
		if err := s.lockRow(ctx, &plans[i]); err != nil {
			return nil, plans[i].index, err
		}
	}
	var added []string
	for i := range plans {
		if plans[i].Kind != ChangeInsert {
			if err := s.writeRow(ctx, &plans[i]); err != nil {
				return nil, plans[i].index, err
			}
			continue
		}
		key, err := s.insertRow(ctx, &plans[i])
		if err != nil {
			return nil, plans[i].index, err
		}
		if key != "" {
			added = append(added, key)
		}
	}
	return added, -1, ctx.Err()
}

// pinTable keeps the table of a change from being altered, renamed or dropped
// until the transaction ends, and reads what can be changed in it again. onlyNew
// says that no row it has is changed.
func (s *Session) pinTable(ctx context.Context, p planned, onlyNew bool) (*editInfo, error) {
	// Locks the table and no row.
	sql := "SELECT FROM " + p.info.name + " WHERE false"
	if !onlyNew {
		sql += " FOR UPDATE"
	}
	if _, err := s.cs.Conn.Exec(ctx, sql); err != nil {
		var pg *pgconn.PgError
		if errors.As(err, &pg) && (pg.Code == "42P01" || pg.Code == "3F000") {
			return nil, apperr.New(apperr.CodeConflict, msgTableChanged)
		}
		return nil, err
	}
	edit, info, err := resolveEdit(ctx, s.cs.Conn, p.columns)
	if err != nil {
		return nil, err
	}
	if info == nil {
		return nil, apperr.New(apperr.CodeConflict, edit.Reason+" Nothing was written.")
	}
	// The table that has the name now is not the one the rows came from.
	if info.name != p.info.name {
		return nil, apperr.New(apperr.CodeConflict, msgTableChanged)
	}
	return info, nil
}

// where finds the row of a change by its key. The parameters go after those in
// args.
func (p *planned) where(args []any) (string, []any) {
	parts := make([]string, len(p.info.key))
	for i, k := range p.info.key {
		args = append(args, p.keyText(k))
		parts[i] = fmt.Sprintf("%s %s $%d::pg_catalog.text::%s", p.info.columns[k].name, p.info.equal[i], len(args), p.info.columns[k].base)
	}
	return strings.Join(parts, " AND "), args
}

// compared are the columns that must hold what the user saw: the key and the
// cells changed, or all that is on screen for a delete.
func (p *planned) compared() []int {
	cols := slices.Clone(p.info.key)
	if p.Kind == ChangeDelete {
		for i, c := range p.info.columns {
			if c.attnum > 0 && !slices.Contains(cols, i) {
				cols = append(cols, i)
			}
		}
		return cols
	}
	for _, c := range p.Set {
		cols = append(cols, c.Column)
	}
	return cols
}

// lockRow locks the row of a change until the transaction ends, and compares it
// with what the user saw.
func (s *Session) lockRow(ctx context.Context, p *planned) error {
	where, args := p.where(nil)
	cols := p.compared()
	names := make([]string, len(cols))
	for i, c := range cols {
		names[i] = p.info.columns[c].name
	}
	rows, err := s.cs.Conn.Query(ctx,
		"SELECT "+strings.Join(names, ", ")+" FROM "+p.info.name+" WHERE "+where+" FOR UPDATE", args...)
	if err != nil {
		return err
	}
	defer rows.Close()

	found, same := 0, true
	for rows.Next() {
		found++
		same = same && p.matches(cols, rows)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	switch {
	case found == 0:
		return apperr.New(apperr.CodeConflict, msgRowGone)
	case found > 1:
		return apperr.New(apperr.CodeConflict, "The key names more than one row. Nothing was written.")
	case !same:
		return apperr.New(apperr.CodeConflict, msgRowChanged)
	}
	return nil
}

// matches says whether the row being read holds the values the user saw in these
// columns.
func (p *planned) matches(cols []int, rows pgx.Rows) bool {
	fds, raw := rows.FieldDescriptions(), rows.RawValues()
	for i, c := range cols {
		if hashCell(fds[i].DataTypeOID, fds[i].Format, raw[i]) != p.hashes[c] {
			return false
		}
	}
	return true
}

func (s *Session) writeRow(ctx context.Context, p *planned) error {
	var sql string
	var args []any
	if p.Kind == ChangeDelete {
		where, a := p.where(nil)
		sql, args = "DELETE FROM "+p.info.name+" WHERE "+where, a
	} else {
		sets := make([]string, len(p.Set))
		for i, c := range p.Set {
			args = append(args, c.Value)
			col := p.info.columns[c.Column]
			sets[i] = fmt.Sprintf("%s = $%d::pg_catalog.text::%s", col.name, len(args), col.base)
		}
		where, a := p.where(args)
		sql, args = "UPDATE "+p.info.name+" SET "+strings.Join(sets, ", ")+" WHERE "+where, a
	}

	tag, err := s.cs.Conn.Exec(ctx, sql, args...)
	if err != nil {
		return err
	}
	return oneRow(tag)
}

// insertRow adds a new row, and returns the name of it (see rowName), "" when the
// database is not asked for its key.
func (s *Session) insertRow(ctx context.Context, p *planned) (string, error) {
	var args []any
	sql := p.insert(func(c CellChange) string {
		args = append(args, c.Value)
		return fmt.Sprintf("$%d::text::%s", len(args), p.info.columns[c.Column].base)
	})
	if p.info.plainInsert {
		tag, err := s.cs.Conn.Exec(ctx, sql, args...)
		if err != nil {
			return "", err
		}
		return "", oneRow(tag)
	}

	names := make([]string, len(p.info.key))
	for i, k := range p.info.key {
		names[i] = p.info.columns[k].name
	}
	rows, err := s.cs.Conn.Query(ctx, sql+"\nRETURNING "+strings.Join(names, ", "), args...)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	name := ""
	for rows.Next() {
		fds, raw := rows.FieldDescriptions(), rows.RawValues()
		hashes := make([]uint64, len(raw))
		for i := range raw {
			hashes[i] = hashCell(fds[i].DataTypeOID, fds[i].Format, raw[i])
		}
		name = rowName(hashes)
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	return name, oneRow(rows.CommandTag())
}

// oneRow refuses a statement that did not touch exactly one row.
func oneRow(tag pgconn.CommandTag) error {
	if n := tag.RowsAffected(); n != 1 {
		return apperr.New(apperr.CodeConflict, fmt.Sprintf(
			"The database changed %d rows instead of 1 (a trigger or a rule may be the cause). Nothing was written.", n))
	}
	return nil
}

// giveUp rolls back, and says why nothing was written. The error is for a lost
// connection, on which nothing was written either.
func (s *Session) giveUp(ctx context.Context, index int, cause error) (*ApplyFailed, error) {
	cancelled := ctx.Err() != nil
	s.rollback(ctx)
	if s.cs.Conn.IsClosed() {
		e := apperr.New(apperr.CodeConnRefused, msgLostBefore)
		e.Retryable = true
		return nil, e
	}
	if cancelled {
		return &ApplyFailed{Index: -1, Code: apperr.CodeCancelled, Message: "Cancelled. Nothing was written."}, nil
	}
	return failure(index, cause), nil
}

// rollback ends the open transaction, if there is one. It closes a connection on
// which that cannot be done.
func (s *Session) rollback(ctx context.Context) {
	// Not the run's context: it may be the one that was cancelled.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), rollbackTimeout)
	defer cancel()

	pg := s.cs.Conn.PgConn()
	// Twice: a cancel that comes late can hit the ROLLBACK.
	for range 2 {
		if pg.IsClosed() || pg.TxStatus() == 'I' {
			return
		}
		_, _ = s.cs.Conn.Exec(ctx, "ROLLBACK")
	}
	if !pg.IsClosed() && pg.TxStatus() != 'I' {
		_ = s.cs.Conn.Close(ctx)
	}
}

func failure(index int, cause error) *ApplyFailed {
	out := &ApplyFailed{Index: index}
	var pg *pgconn.PgError
	if errors.As(cause, &pg) {
		// 55P03: lock_timeout, 40P01: a deadlock, in which this side gave way.
		if pg.Code == "55P03" || pg.Code == "40P01" {
			out.Code, out.Message = apperr.CodeBusy, msgLocked
			return out
		}
		e := apperr.From(pg)
		out.Code, out.Message, out.Detail = e.Code, pg.Message, e.Detail
		// Not null and check: the detail is the whole row, which is on screen.
		if pg.Code == "23502" || pg.Code == "23514" {
			out.Detail = ""
		}
		return out
	}
	e := apperr.From(cause)
	out.Code, out.Message, out.Detail = e.Code, e.Message, e.Detail
	return out
}

// commit ends the transaction. A deferred constraint can still refuse it. The
// error is for a connection lost while the server was at it: the changes may be
// saved or not.
func (s *Session) commit(ctx context.Context) (*ApplyFailed, error) {
	// A cancel now would leave the outcome open, so it is too late for one.
	cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), commitTimeout)
	defer cancel()

	tag, err := s.cs.Conn.Exec(cctx, "COMMIT")
	var pg *pgconn.PgError
	switch {
	case err == nil && tag.String() == "COMMIT":
		return nil, nil
	case err == nil:
		return &ApplyFailed{Index: -1, Code: apperr.CodeInternal, Message: "The database rolled the changes back. Nothing was written."}, nil
	case errors.As(err, &pg) && !s.cs.Conn.IsClosed():
		return failure(-1, err), nil
	}
	_ = s.cs.Conn.Close(cctx)
	return nil, apperr.New(apperr.CodeConnRefused, msgUnknown)
}

// CellText reads the value of a cell from the table as PostgreSQL writes it, for
// the editor to start from: what the grid shows of some types is shortened or
// written another way. A cell that changed since it was read is a CONFLICT. NULL
// gives an empty text.
func (s *Session) CellText(ctx context.Context, resultID string, row, column int) (string, error) {
	ctx, done, err := s.start(ctx)
	if err != nil {
		return "", err
	}
	defer done()

	// An error here would break the user's transaction.
	if s.cs.Conn.PgConn().TxStatus() != 'I' {
		return "", apperr.New(apperr.CodeValidation, msgOpenTx)
	}
	// The checks of an update apply: only a cell that can be changed is read.
	value := ""
	plans, err := s.plan(ChangeSet{Changes: []Change{{
		ResultID: resultID, Row: row, Kind: ChangeUpdate, Set: []CellChange{{Column: column, Value: &value}},
	}}}, nil)
	if err != nil {
		return "", err
	}
	p := &plans[0]
	name := p.info.columns[column].name
	where, args := p.where(nil)

	rows, err := s.cs.Conn.Query(ctx, "SELECT "+name+", "+name+"::pg_catalog.text FROM "+p.info.name+" WHERE "+where, args...)
	if err != nil {
		return "", s.readFailed(err)
	}
	defer rows.Close()
	found, same := 0, true
	var text string
	for rows.Next() {
		found++
		same = same && p.matches([]int{column}, rows)
		text = string(rows.RawValues()[1])
	}
	if err := rows.Err(); err != nil {
		return "", s.readFailed(err)
	}
	if found != 1 || !same {
		return "", apperr.New(apperr.CodeConflict, "This cell changed since it was read. Run the query again.")
	}
	return text, nil
}

// RowValues reads a row from the table for a copy of it to start from: the value
// of each column a new row can be given, but those of its primary key, which the
// copy cannot share. A row that changed since it was read is a CONFLICT.
func (s *Session) RowValues(ctx context.Context, resultID string, row int) ([]CellChange, error) {
	ctx, done, err := s.start(ctx)
	if err != nil {
		return nil, err
	}
	defer done()

	// An error here would break the user's transaction.
	if s.cs.Conn.PgConn().TxStatus() != 'I' {
		return nil, apperr.New(apperr.CodeValidation, msgOpenTx)
	}
	p, err := s.planOne(Change{ResultID: resultID, Row: row})
	if err != nil {
		return nil, err
	}
	out := []CellChange{}
	var cols []int
	var names []string
	seen := map[int]bool{}
	for i, can := range p.info.edit.Columns {
		if can.Insertable && !can.Key && !seen[can.Attnum] {
			seen[can.Attnum] = true
			cols = append(cols, i)
			names = append(names, p.info.columns[i].name)
		}
	}
	if len(cols) == 0 {
		return out, nil
	}
	for _, name := range names[:len(cols)] {
		names = append(names, name+"::text")
	}
	where, args := p.where(nil)

	rows, err := s.cs.Conn.Query(ctx, "SELECT "+strings.Join(names, ", ")+" FROM "+p.info.name+" WHERE "+where, args...)
	if err != nil {
		return nil, s.readFailed(err)
	}
	defer rows.Close()
	found, same := 0, true
	for rows.Next() {
		found++
		same = same && p.matches(cols, rows)
		out = out[:0]
		for i, text := range rows.RawValues()[len(cols):] {
			cell := CellChange{Column: cols[i]}
			if text != nil {
				value := string(text)
				cell.Value = &value
			}
			out = append(out, cell)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, s.readFailed(err)
	}
	if found != 1 || !same {
		return nil, apperr.New(apperr.CodeConflict, "This row changed since it was read. Run the query again.")
	}
	return out, nil
}

func (s *Session) readFailed(err error) error {
	if s.cs.Conn.IsClosed() {
		e := apperr.Wrap(apperr.CodeConnRefused, err)
		s.breaks(e)
		return e
	}
	var pg *pgconn.PgError
	if !errors.As(err, &pg) {
		// The caller gave up, and the connection is fine.
		return apperr.Wrap(apperr.CodeCancelled, err)
	}
	return err
}
