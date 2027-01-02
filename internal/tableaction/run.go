package tableaction

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/conn"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	// lockTimeout is how long an action waits for those who use the table.
	lockTimeout = "5s"
	// commitTimeout is how long the server may take to answer COMMIT.
	commitTimeout = 30 * time.Second
	closeTimeout  = 5 * time.Second
)

const (
	msgNothing  = "Nothing was changed."
	msgReadOnly = "This connection is read only."
	msgChanged  = "This is not the one you saw any more: it was dropped, renamed or created again. " + msgNothing
	msgLocked   = "Another session is using it, and did not finish within 5 seconds. " + msgNothing + " Try again."
	msgOurTab   = "One of your tabs is using it: it has an open transaction, or a query that still runs. " +
		"Commit or roll back in that tab, then try again. " + msgNothing
	msgUnknown = "The connection was lost while this was being saved, so it may have been done. Look at the list of tables before you try again."
)

// Service runs the actions on the saved connections.
type Service struct {
	conns *conn.Service
}

// New returns a service for the connections of conns.
func New(conns *conn.Service) *Service { return &Service{conns: conns} }

// Result is the outcome of an action that was sent to the server.
type Result struct {
	Done bool `json:"done"`
	// Dependents is why it was refused when it was: these are lost too, or
	// emptied too, if the action is run again with them in its Spec.
	Dependents []string `json:"dependents"`
	// Message is what PostgreSQL said then.
	Message string `json:"message"`
	// SQL is the statement that ran last, and Database where, for the history.
	SQL      string `json:"-"`
	Database string `json:"-"`
}

// Run does an action, or nothing of it. An error means that nothing was changed,
// unless its message says otherwise. The result is there, also beside an error,
// once the statement was sent. A production connection answers
// CONFIRM_PRODUCTION until spec.Confirmed is set.
func (s *Service) Run(ctx context.Context, spec Spec) (*Result, error) {
	sql, err := spec.SQL()
	if err != nil {
		return nil, err
	}
	c, err := s.conns.Resolve(ctx, spec.ConnectionUUID)
	if err != nil {
		return nil, err
	}
	if c.ReadOnly {
		return nil, invalid(msgReadOnly)
	}
	if c.Production && !spec.Confirmed {
		return nil, confirmProduction(sql)
	}

	// Its own session: a tab can hold a transaction, and has settings.
	session, err := s.conns.OpenSession(ctx, spec.ConnectionUUID, spec.Database, nil)
	if err != nil {
		if ctx.Err() != nil {
			return nil, cancelled()
		}
		return nil, err
	}
	// Closing it rolls back what was not committed.
	defer func() {
		cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), closeTimeout)
		defer cancel()
		_ = session.Close(cctx)
	}()
	// The settings can have changed since they were read above.
	if session.Production && !spec.Confirmed {
		return nil, confirmProduction(sql)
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

	a := &action{db: session.Conn, spec: spec}
	err = a.run(runCtx)
	if err != nil {
		err = s.explain(ctx, runCtx, session, spec, err)
	}
	if a.result != nil {
		a.result.Database = session.Database()
	}
	return a.result, err
}

func confirmProduction(sql string) error {
	e := apperr.New(apperr.CodeConfirmProduction, "This writes to a production database.")
	e.Detail = sql
	return e
}

func cancelled() error {
	return apperr.New(apperr.CodeCancelled, "Cancelled. "+msgNothing)
}

// action is one run on its connection, which has the search_path of the user:
// what it asks the catalog names the schema of everything (see internal/query,
// equal.go).
type action struct {
	db     *pgx.Conn
	spec   Spec
	result *Result
}

func (a *action) run(ctx context.Context) error {
	for _, sql := range []string{
		// Not READ WRITE, which would let a read-only connection write.
		"BEGIN ISOLATION LEVEL READ COMMITTED",
		"SET LOCAL lock_timeout = '" + lockTimeout + "'",
		// A large materialized view takes as long as it takes.
		"SET LOCAL statement_timeout = 0",
	} {
		if _, err := a.db.Exec(ctx, sql); err != nil {
			return err
		}
	}
	if err := a.check(ctx, sameSQL, a.spec.OID, a.spec.Schema, a.spec.Name, kinds[a.spec.Kind].relkind); err != nil {
		return err
	}
	if err := a.do(ctx); err != nil || len(a.result.Dependents) > 0 {
		return err
	}
	// The name could still have gone to another table in between. Each action
	// locks the one it works on, so the lock says which it was.
	if err := a.check(ctx, lockedSQL, a.spec.OID); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return a.commit(ctx)
}

const (
	sameSQL = `
		SELECT EXISTS (
			SELECT FROM pg_catalog.pg_class c
			JOIN pg_catalog.pg_namespace n ON n.oid OPERATOR(pg_catalog.=) c.relnamespace
			WHERE c.oid OPERATOR(pg_catalog.=) $1::pg_catalog.oid
			  AND n.nspname OPERATOR(pg_catalog.=) $2::pg_catalog.name
			  AND c.relname OPERATOR(pg_catalog.=) $3::pg_catalog.name
			  AND c.relkind::pg_catalog.text OPERATOR(pg_catalog.=) $4::pg_catalog.text)`

	lockedSQL = `
		SELECT EXISTS (
			SELECT FROM pg_catalog.pg_locks l
			WHERE l.pid OPERATOR(pg_catalog.=) pg_catalog.pg_backend_pid()
			  AND l.relation OPERATOR(pg_catalog.=) $1::pg_catalog.oid
			  AND l.mode OPERATOR(pg_catalog.=) 'AccessExclusiveLock'::pg_catalog.text AND l.granted)`

	// cascadeSQL lists the tables that TRUNCATE ... CASCADE empties besides this
	// one and its partitions: those with a foreign key to it, those with one to
	// these, and so on, with their partitions.
	cascadeSQL = `
		WITH RECURSIVE parts(above, oid) AS (
			SELECT i.inhparent, i.inhrelid FROM pg_catalog.pg_inherits i
			JOIN pg_catalog.pg_class c ON c.oid OPERATOR(pg_catalog.=) i.inhrelid
			WHERE c.relispartition
		), links(above, oid) AS (
			SELECT * FROM parts
			UNION ALL
			SELECT con.confrelid, con.conrelid FROM pg_catalog.pg_constraint con
			WHERE con.contype::pg_catalog.text OPERATOR(pg_catalog.=) 'f'::pg_catalog.text
		), own(oid) AS (
			SELECT $1::pg_catalog.oid
			UNION
			SELECT p.oid FROM own JOIN parts p ON p.above OPERATOR(pg_catalog.=) own.oid
		), emptied(oid) AS (
			SELECT oid FROM own
			UNION
			SELECT l.oid FROM emptied e JOIN links l ON l.above OPERATOR(pg_catalog.=) e.oid
		)
		SELECT n.nspname::pg_catalog.text, c.relname::pg_catalog.text
		FROM emptied e
		JOIN pg_catalog.pg_class c ON c.oid OPERATOR(pg_catalog.=) e.oid
		JOIN pg_catalog.pg_namespace n ON n.oid OPERATOR(pg_catalog.=) c.relnamespace
		WHERE NOT EXISTS (SELECT FROM own WHERE own.oid OPERATOR(pg_catalog.=) e.oid)
		ORDER BY 1, 2`

	// holdersSQL tells whether one of these backends has a lock on a table, one of
	// its partitions, or a table linked to it by a foreign key: an action can have
	// to wait for any of them.
	holdersSQL = `
		SELECT EXISTS (
			SELECT FROM pg_catalog.pg_locks l
			JOIN (
				SELECT $1::pg_catalog.oid AS oid
				UNION ALL SELECT inhrelid FROM pg_catalog.pg_inherits WHERE inhparent OPERATOR(pg_catalog.=) $1::pg_catalog.oid
				UNION ALL SELECT conrelid FROM pg_catalog.pg_constraint WHERE confrelid OPERATOR(pg_catalog.=) $1::pg_catalog.oid
				UNION ALL SELECT confrelid FROM pg_catalog.pg_constraint WHERE conrelid OPERATOR(pg_catalog.=) $1::pg_catalog.oid
			) t ON t.oid OPERATOR(pg_catalog.=) l.relation
			WHERE l.granted AND l.pid OPERATOR(pg_catalog.=) ANY ($2::pg_catalog.int4[]))`
)

// check refuses the action when a question about its table is answered with no.
func (a *action) check(ctx context.Context, sql string, args ...any) error {
	var yes bool
	if err := a.db.QueryRow(ctx, sql, args...).Scan(&yes); err != nil {
		return err
	}
	if !yes {
		return apperr.New(apperr.CodeConflict, msgChanged)
	}
	return nil
}

const (
	savepoint  = "SAVEPOINT puresql"
	rollbackTo = "ROLLBACK TO SAVEPOINT puresql"
)

// do runs the statement. It always tries without CASCADE first: that is how
// PostgreSQL says what depends on the table now, and CASCADE only follows when
// this is what the user agreed to.
func (a *action) do(ctx context.Context) error {
	with := a.spec
	a.spec.Dependents = nil
	if _, err := a.db.Exec(ctx, savepoint); err != nil {
		return err
	}
	refused := a.exec(ctx)
	if refused == nil {
		return nil
	}
	var pg *pgconn.PgError
	if !errors.As(refused, &pg) {
		return refused
	}
	var found []string
	var err error
	switch {
	case a.spec.Action == Drop && pg.Code == "2BP01": // dependent_objects_still_exist
		found, err = a.dropped(ctx)
	case a.spec.Action == Empty && pg.Code == "0A000": // feature_not_supported
		found, err = a.emptied(ctx)
	}
	if err != nil {
		return err
	}
	if len(found) == 0 {
		return refused
	}
	if !slices.Equal(found, with.Dependents) {
		a.result.Dependents, a.result.Message = found, sentence(pg.Message)
		return nil
	}
	a.spec = with
	return a.exec(ctx)
}

func (a *action) exec(ctx context.Context) error {
	sql, err := a.spec.SQL()
	if err != nil {
		return err
	}
	a.result = &Result{SQL: sql, Dependents: []string{}}
	_, err = a.db.Exec(ctx, sql)
	return err
}

// dropped is what stands in the way of a DROP, in the words of PostgreSQL. It is
// asked again with an empty path, so that each name comes with its schema.
func (a *action) dropped(ctx context.Context) ([]string, error) {
	for _, sql := range []string{rollbackTo, "SET LOCAL search_path = pg_catalog, pg_temp"} {
		if _, err := a.db.Exec(ctx, sql); err != nil {
			return nil, err
		}
	}
	err := a.exec(ctx)
	if _, back := a.db.Exec(ctx, rollbackTo); back != nil {
		return nil, back
	}
	var pg *pgconn.PgError
	if !errors.As(err, &pg) || pg.Code != "2BP01" || pg.Detail == "" {
		return nil, err
	}
	return strings.Split(pg.Detail, "\n"), nil
}

// emptied is what a TRUNCATE has to empty as well. PostgreSQL names only the
// first of them, so the rest comes from its foreign keys.
func (a *action) emptied(ctx context.Context) ([]string, error) {
	if _, err := a.db.Exec(ctx, rollbackTo); err != nil {
		return nil, err
	}
	rows, err := a.db.Query(ctx, cascadeSQL, a.spec.OID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (string, error) {
		var schema, name string
		err := row.Scan(&schema, &name)
		return "table " + schema + "." + name, err
	})
}

// commit ends the transaction.
func (a *action) commit(ctx context.Context) error {
	// A cancel now would leave the outcome open, so it is too late for one.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), commitTimeout)
	defer cancel()

	tag, err := a.db.Exec(ctx, "COMMIT")
	var pg *pgconn.PgError
	switch {
	case err == nil && tag.String() == "COMMIT":
		a.result.Done = true
		return nil
	case err == nil:
		return apperr.New(apperr.CodeInternal, "The database rolled it back. "+msgNothing)
	case errors.As(err, &pg) && !a.db.IsClosed():
		return err
	}
	return apperr.New(apperr.CodeConnRefused, msgUnknown)
}

// explain makes of an error what the user can act on.
func (s *Service) explain(ctx, runCtx context.Context, session *conn.Session, spec Spec, cause error) error {
	var known *apperr.Error
	if errors.As(cause, &known) {
		return known
	}
	if ctx.Err() != nil {
		return cancelled()
	}
	if runCtx.Err() != nil {
		return apperr.New(apperr.CodeConnRefused, "This connection was changed or removed. "+msgNothing)
	}
	var pg *pgconn.PgError
	if !errors.As(cause, &pg) || session.Conn.IsClosed() {
		e := apperr.New(apperr.CodeConnRefused, "The connection was lost. "+msgNothing)
		e.Detail = apperr.From(cause).Message
		e.Retryable = true
		return e
	}
	// 55P03: lock_timeout, 40P01: a deadlock, in which this side gave way.
	if pg.Code == "55P03" || pg.Code == "40P01" {
		message := msgLocked
		if s.heldByTab(ctx, session, spec.OID) {
			message = msgOurTab
		}
		e := apperr.New(apperr.CodeBusy, message)
		e.Retryable = true
		return e
	}
	e := apperr.From(pg)
	out := apperr.New(e.Code, sentence(pg.Message)+" "+msgNothing)
	out.Detail = strings.TrimSpace(e.Detail + "\n" + pg.Hint)
	return out
}

// heldByTab tells whether a session of the application is what an action waited
// for. When that cannot be told, it says no.
func (s *Service) heldByTab(ctx context.Context, session *conn.Session, oid uint32) bool {
	if _, err := session.Conn.Exec(ctx, "ROLLBACK"); err != nil {
		return false
	}
	var held bool
	err := session.Conn.QueryRow(ctx, holdersSQL, oid, s.conns.SessionPIDs(session.ConnectionID())).Scan(&held)
	return err == nil && held
}

// sentence ends a message of PostgreSQL, which has no full stop.
func sentence(s string) string { return strings.TrimRight(s, ".") + "." }
