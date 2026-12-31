package query

import (
	"context"
	"errors"
	"strings"
	"time"

	"pureSQL/internal/apperr"

	"github.com/jackc/pgx/v5/pgconn"
)

// ExplainRequest asks for the plan of one statement.
type ExplainRequest struct {
	SQL string `json:"sql"`
	// Analyze runs the statement to measure it. What it writes is rolled back.
	Analyze bool `json:"analyze"`
	// Confirmed says the user agreed to run a statement that writes.
	Confirmed bool `json:"confirmed"`
}

const (
	explainEstimate = "EXPLAIN (FORMAT JSON) "
	explainAnalyze  = "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "

	explainSavepoint = "puresql_explain"
	undoTimeout      = 5 * time.Second
)

// Explain returns the plan of a statement. It always works in a transaction of
// its own, or behind a savepoint of the one that is open, and undoes it, so the
// session is left as it was. An error of the statement, or its cancellation, is
// in the plan; the returned error is for what could not start or lost the
// connection.
func (s *Session) Explain(ctx context.Context, req ExplainRequest) (*Plan, error) {
	runCtx, end, err := s.start(ctx)
	if err != nil {
		return nil, err
	}
	defer end()

	st, err := explainable(req.SQL)
	if err != nil {
		return nil, err
	}
	if req.Analyze && !req.Confirmed {
		if err := s.confirmAnalyze(st); err != nil {
			return nil, err
		}
	}

	raw, failure, err := s.explain(runCtx, st, req.Analyze)
	if err != nil {
		// Nobody knows what is still open on it: do not use it again.
		_ = s.cs.Conn.Close(context.Background())
		lost := apperr.Wrap(apperr.CodeConnRefused, err)
		s.mu.Lock()
		s.broken = lost
		s.mu.Unlock()
		return nil, lost
	}
	plan := &Plan{Nodes: []PlanNode{}}
	if failure == nil {
		plan, failure = parsePlan(raw)
	}
	if failure != nil {
		var refused *apperr.Error
		if errors.As(failure, &refused) {
			return nil, refused
		}
		plan = &Plan{Nodes: []PlanNode{}, Error: explainError(failure, st, runCtx.Err() != nil)}
	}
	plan.Analyzed = req.Analyze
	return plan, nil
}

// explain sends the EXPLAIN and undoes what it did. failure is an error of the
// statement; err means that the session was not put back as it was.
func (s *Session) explain(ctx context.Context, st Statement, analyze bool) (raw []byte, failure, err error) {
	c := s.cs.Conn
	status := c.PgConn().TxStatus()
	open := "BEGIN"
	switch status {
	case 'T':
		open = "SAVEPOINT " + explainSavepoint
	case 'E':
		return nil, apperr.New(apperr.CodeValidation, "A statement of this transaction failed. Roll back, then explain."), nil
	}
	if ctx.Err() != nil {
		return nil, ctx.Err(), nil
	}
	// Not with ctx: a cancel that hits the SAVEPOINT would fail the user's
	// transaction, with nothing to go back to.
	octx, cancel := context.WithTimeout(context.Background(), undoTimeout)
	defer cancel()
	if _, err := c.Exec(octx, open); err != nil {
		return nil, nil, err
	}

	prefix := explainEstimate
	if analyze {
		prefix = explainAnalyze
	}
	failure = withoutPrefix(c.QueryRow(ctx, prefix+st.SQL).Scan(&raw), len(prefix))
	if c.IsClosed() {
		return nil, nil, failure
	}
	return raw, failure, s.undoExplain(status)
}

// explainable returns the one statement of a script, if EXPLAIN takes it.
func explainable(sql string) (Statement, error) {
	stmts := Split(sql)
	if len(stmts) != 1 {
		return Statement{}, apperr.New(apperr.CodeValidation, "Explain takes one statement at a time.")
	}
	word := ""
	if t := tokens(stmts[0].SQL); len(t) > 0 {
		word = t[0].word
	}
	switch word {
	case "SELECT", "WITH", "VALUES", "TABLE", "INSERT", "UPDATE", "DELETE", "MERGE", "EXECUTE", "DECLARE", "CREATE", "(":
		return stmts[0], nil
	case "EXPLAIN":
		return Statement{}, apperr.New(apperr.CodeValidation, "This is an EXPLAIN already. Run it, or explain the statement alone.")
	}
	return Statement{}, apperr.New(apperr.CodeValidation, "There is no plan for this statement. Explain works on SELECT, INSERT, UPDATE, DELETE and MERGE.")
}

// confirmAnalyze is the question to ask before a statement that writes is
// measured, or nil. The detail is what makes it dangerous, if anything does.
func (s *Session) confirmAnalyze(st Statement) error {
	if len(NotReads([]Statement{st})) == 0 {
		return nil
	}
	code := apperr.CodeConfirmRequired
	if s.cs.Production {
		code = apperr.CodeConfirmProduction
	}
	e := apperr.New(code, "Measuring this statement runs it, and it writes.")
	e.Detail = strings.Join(statementDangers(st.SQL), "\n")
	return e
}

// undoExplain takes the session back to where it was before Explain: to 'I' with
// a ROLLBACK, to 'T' by undoing the savepoint. It has its own time limit, as the
// run may have been cancelled, and tries twice, as a late cancel can hit it.
func (s *Session) undoExplain(status byte) error {
	ctx, cancel := context.WithTimeout(context.Background(), undoTimeout)
	defer cancel()
	pg := s.cs.Conn.PgConn()

	undo := "ROLLBACK"
	if status == 'T' {
		undo = "ROLLBACK TO SAVEPOINT " + explainSavepoint + "; RELEASE SAVEPOINT " + explainSavepoint
	}
	var err error
	for range 2 {
		if _, err = s.cs.Conn.Exec(ctx, undo); err == nil && pg.TxStatus() == status {
			return nil
		}
	}
	if err == nil {
		err = errors.New("the transaction could not be restored after the explain")
	}
	return err
}

// withoutPrefix moves the position of a server error from the EXPLAIN that was
// sent to the statement in it.
func withoutPrefix(err error, prefix int) error {
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		pg.Position = max(pg.Position-int32(prefix), 0)
	}
	return err
}

// explainError is the error of the statement. A cancel that came between two
// statements never reached the server, and is one all the same.
func explainError(err error, st Statement, cancelled bool) *StatementError {
	var pg *pgconn.PgError
	if !errors.As(err, &pg) {
		e := &StatementError{Code: apperr.From(err).Code, Message: err.Error(), Position: -1}
		if cancelled {
			e.Code, e.Message = apperr.CodeCancelled, "canceling statement due to user request"
		}
		return e
	}
	e := statementError(pg, st)
	if e.Code == apperr.CodeCancelled && !cancelled {
		// The statement timeout has the same SQLSTATE as the user's cancel.
		e.Code = apperr.CodeInternal
	}
	return e
}
