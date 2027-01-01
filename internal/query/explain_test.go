package query

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"
)

func explain(t *testing.T, s *Session, req ExplainRequest) *Plan {
	t.Helper()
	p, err := s.Explain(bg, req)
	if err != nil {
		t.Fatalf("Explain(%q): %v", req.SQL, err)
	}
	return p
}

// cell is the first value of the first row.
func cell(t *testing.T, s *Session, sql string) string {
	t.Helper()
	st := run(t, s, sql).Statements[0]
	if st.Error != nil {
		t.Fatalf("%q: %s", sql, st.Error.Message)
	}
	return fmt.Sprint(st.Set.Rows[0][0])
}

func TestExplainEstimates(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	run(t, s, "create table t as select g id from generate_series(1, 100) g")

	p := explain(t, s, ExplainRequest{SQL: "-- all of them\nselect * from t where id > 5 order by id;"})

	if p.Error != nil || p.Analyzed || len(p.Nodes) != 2 || p.Nodes[0].Title != "Sort" || p.Nodes[1].Title != "Seq Scan on t" {
		t.Fatalf("plan = %+v", p)
	}
	if n := p.Nodes[1]; n.Filter != "(id > 5)" || n.Cost == 0 || n.PlanRows == 0 || n.Loops != 0 {
		t.Errorf("scan = %+v", n)
	}
	if !strings.Contains(p.JSON, `"Node Type": "Seq Scan"`) {
		t.Errorf("json = %s", p.JSON)
	}
	// A write is only planned, so there is nothing to confirm.
	if p := explain(t, s, ExplainRequest{SQL: "delete from t"}); p.Error != nil || p.Nodes[0].Title != "Delete on t" {
		t.Errorf("delete = %+v", p)
	}
	if got := cell(t, s, "select count(*) from t"); got != "100" {
		t.Errorf("rows left = %s", got)
	}
}

func TestExplainAnalyzeRollsAWriteBack(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	run(t, s, "create table t (id serial, n int); insert into t (n) select g from generate_series(1, 10) g")

	p := explain(t, s, ExplainRequest{SQL: "delete from t", Analyze: true, Confirmed: true})
	if p.Error != nil || !p.Analyzed || p.ExecutionMs == 0 || p.Nodes[1].Rows != 10 {
		t.Fatalf("plan = %+v", p)
	}
	explain(t, s, ExplainRequest{SQL: "create table made as select 1", Analyze: true, Confirmed: true})
	explain(t, s, ExplainRequest{SQL: "insert into t (n) values (1)", Analyze: true, Confirmed: true})

	if got := cell(t, s, "select count(*) from t"); got != "10" {
		t.Errorf("rows left = %s, want 10", got)
	}
	if got := cell(t, s, "select to_regclass('made') is null"); got != "true" {
		t.Error("the table was created")
	}
	// What the dialog warns of: a sequence does not go back.
	if got := cell(t, s, "select nextval('t_id_seq')"); got != "12" {
		t.Errorf("the sequence gave %s, want 12", got)
	}
	if s.TxStatus() != TxIdle {
		t.Errorf("tx = %v", s.TxStatus())
	}
}

func TestExplainAnalyzeAsksBeforeAWrite(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	run(t, s, "create table t (id int)")

	for sql, detail := range map[string]string{
		"insert into t values (1)":                           "",
		"delete from t":                                      "DELETE without WHERE affects every row",
		"with d as (delete from t where id = 1) select 1":    "",
		"select 1 into u":                                    "",
		"create table u as select 1":                         "",
		"with d as (delete from t returning id) table t":     "DELETE without WHERE affects every row",
		"/* select */ update t set id = 1 where id = 2 -- x": "",
	} {
		_, err := s.Explain(bg, ExplainRequest{SQL: sql, Analyze: true})
		if e := apperr.From(err); err == nil || e.Code != apperr.CodeConfirmRequired || e.Detail != detail {
			t.Errorf("%q: %+v, want the question with %q", sql, e, detail)
		}
	}
	explain(t, s, ExplainRequest{SQL: "select 1", Analyze: true})

	c := f.saved
	c.Production = true
	if err := f.conns.Update(bg, c, model.Credentials{}); err != nil {
		t.Fatal(err)
	}
	s = f.open()
	_, err := s.Explain(bg, ExplainRequest{SQL: "insert into t values (1)", Analyze: true})
	if e := apperr.From(err); err == nil || e.Code != apperr.CodeConfirmProduction {
		t.Errorf("production: %v", err)
	}
	explain(t, s, ExplainRequest{SQL: "insert into t values (1)"})
}

func TestExplainLeavesTheOpenTransactionAsItWas(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	run(t, s, "create table t (id int)")
	before := run(t, s, "begin; insert into t values (1); savepoint puresql_explain; insert into t values (2)")

	explain(t, s, ExplainRequest{SQL: "delete from t", Analyze: true, Confirmed: true})
	explain(t, s, ExplainRequest{SQL: "select * from t"})
	if p := explain(t, s, ExplainRequest{SQL: "select 1/0 from t", Analyze: true}); p.Error == nil || p.Error.SQLState != "22012" {
		t.Errorf("error = %+v", p.Error)
	}

	res := run(t, s, "select count(*) from t")
	if got := fmt.Sprint(res.Statements[0].Set.Rows[0][0]); got != "2" {
		t.Errorf("rows = %s, want the 2 of the transaction", got)
	}
	// The explains are not statements of it.
	if res.TxStatus != TxActive || res.TxStatements != before.TxStatements+1 || res.TxStartedAt != before.TxStartedAt {
		t.Errorf("result = %+v, before %+v", res, before)
	}
	// The user's own savepoint of that name is still theirs.
	run(t, s, "rollback to savepoint puresql_explain; commit")
	if got := cell(t, s, "select count(*) from t"); got != "1" {
		t.Errorf("rows = %s, want 1", got)
	}
}

func TestExplainRefusesAFailedTransaction(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	run(t, s, "begin; select 1/0")

	_, err := s.Explain(bg, ExplainRequest{SQL: "select 1"})

	if e := apperr.From(err); err == nil || e.Code != apperr.CodeValidation {
		t.Errorf("err = %v, want VALIDATION", err)
	}
	if got := run(t, s, "rollback").TxStatus; got != TxIdle {
		t.Errorf("after rollback = %v", got)
	}
}

func TestExplainTakesOneStatementWithAPlan(t *testing.T) {
	for _, sql := range []string{
		"", "-- nothing", "select 1; select 2", "explain select 1", "vacuum", "begin", "commit", "do $$ begin end $$", "call p()", "set a = 1",
	} {
		if _, err := explainable(sql); err == nil || apperr.From(err).Code != apperr.CodeValidation {
			t.Errorf("%q: %v, want VALIDATION", sql, err)
		}
	}
	for _, sql := range []string{
		"select 1;", "(select 1) union (select 2)", "values (1)", "table t", "merge into t using u on true when matched then delete",
		"execute p", "declare c cursor for select 1", "create table t as select 1", "with a as (select 1) table a",
	} {
		if _, err := explainable(sql); err != nil {
			t.Errorf("%q: %v", sql, err)
		}
	}
}

func TestExplainMapsThePositionOfAnError(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()

	for _, analyze := range []bool{false, true} {
		sql := "  select 'é', nope from pg_class"
		p := explain(t, s, ExplainRequest{SQL: sql, Analyze: analyze})
		if p.Error == nil || p.Error.Position < 0 || !strings.HasPrefix(sql[p.Error.Position:], "nope") {
			t.Errorf("analyze %v: error = %+v", analyze, p.Error)
		}
	}
	// A parameter is refused before or by the server, and the tab goes on.
	if p := explain(t, s, ExplainRequest{SQL: "select $1::int"}); p.Error == nil {
		t.Error("a parameter without a value was explained")
	}
	run(t, s, "select 1")
}

func TestCancelledExplainKeepsTheConnection(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	run(t, s, "create table t (id int)")

	for _, begin := range []bool{false, true} {
		want := TxIdle
		if begin {
			want = TxActive
			run(t, s, "begin; insert into t values (1)")
		}
		// Before anything was sent, while the statement runs, and in between.
		for _, wait := range []time.Duration{0, time.Millisecond, 5 * time.Millisecond, 300 * time.Millisecond} {
			ctx, cancel := context.WithTimeout(bg, 0)
			if wait > 0 {
				cancel()
				ctx, cancel = context.WithCancel(bg)
				time.AfterFunc(wait, cancel)
			}
			p, err := s.Explain(ctx, ExplainRequest{SQL: "select pg_sleep(20)", Analyze: true})
			cancel()
			if err != nil {
				t.Fatalf("begin %v, %v: the connection was lost: %v", begin, wait, err)
			}
			if p.Error == nil || p.Error.Code != apperr.CodeCancelled {
				t.Errorf("begin %v, %v: error = %+v, want CANCELLED", begin, wait, p.Error)
			}
			if got := run(t, s, "select 1").TxStatus; got != want {
				t.Fatalf("begin %v, %v: tx = %v, want %v", begin, wait, got, want)
			}
			// On a slow way to the server, its cancel request can still be on its
			// way, and must not hit the next one.
			time.Sleep(500 * time.Millisecond)
		}
	}
	if got := cell(t, s, "select count(*) from t"); got != "1" {
		t.Errorf("rows = %s, want the one of the transaction", got)
	}
}

func TestExplainAnalyzeOverTheStatementTimeout(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	run(t, s, "set statement_timeout = '200ms'")

	p := explain(t, s, ExplainRequest{SQL: "select pg_sleep(10)", Analyze: true})

	if p.Error == nil || p.Error.SQLState != "57014" || p.Error.Code == apperr.CodeCancelled {
		t.Errorf("error = %+v, want the timeout, not a cancel", p.Error)
	}
	if got := run(t, s, "select 1").TxStatus; got != TxIdle {
		t.Errorf("tx = %v", got)
	}
}

func TestExplainOnAReadOnlyConnection(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	run(t, f.open(), "create table t (id int)")
	c := f.saved
	c.ReadOnly = true
	if err := f.conns.Update(bg, c, model.Credentials{}); err != nil {
		t.Fatal(err)
	}
	s := f.open()

	if p := explain(t, s, ExplainRequest{SQL: "insert into t values (1)"}); p.Error != nil {
		t.Errorf("the estimate failed: %+v", p.Error)
	}
	p := explain(t, s, ExplainRequest{SQL: "insert into t values (1)", Analyze: true, Confirmed: true})
	if p.Error == nil || p.Error.SQLState != "25006" {
		t.Errorf("error = %+v, want read-only", p.Error)
	}
	// Typed by hand it is refused by the server too.
	if st := run(t, s, "explain analyze insert into t values (1)").Statements[0]; st.Error == nil || st.Error.SQLState != "25006" {
		t.Errorf("typed: %+v, want read-only", st.Error)
	}
}

func TestExplainMarksALostConnection(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	pid := cell(t, s, "select pg_backend_pid()")
	pgtest.Admin(t, f.server, "select pg_terminate_backend("+pid+")")
	time.Sleep(200 * time.Millisecond)

	for range 2 {
		if _, err := s.Explain(bg, ExplainRequest{SQL: "select 1"}); err == nil || apperr.From(err).Code != apperr.CodeConnRefused {
			t.Errorf("err = %v, want CONN_REFUSED", err)
		}
	}
	if _, err := s.Run(bg, Request{SQL: "select 1"}); err == nil {
		t.Error("the broken session accepted a run")
	}
}

func TestExplainOfAParallelQuery(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	run(t, s, `create table big as select g id from generate_series(1, 100000) g; analyze big;
		set max_parallel_workers_per_gather = 2; set parallel_setup_cost = 0; set parallel_tuple_cost = 0; set min_parallel_table_scan_size = 0`)

	p := explain(t, s, ExplainRequest{SQL: "select count(*) from big where id % 2 = 0", Analyze: true})

	var scan *PlanNode
	for i := range p.Nodes {
		n := &p.Nodes[i]
		// No step takes longer than the whole, whoever helped (with some room
		// for the clocks of the workers).
		if n.TotalMs > p.ExecutionMs*1.1+5 {
			t.Errorf("%s took %v of %v ms", n.Title, n.TotalMs, p.ExecutionMs)
		}
		if n.Relation == "big" {
			scan = n
		}
	}
	if scan == nil || !strings.HasPrefix(scan.Title, "Parallel") {
		t.Fatalf("not a parallel plan: %+v", p.Nodes)
	}
	// Before PostgreSQL 18 the average of one loop is rounded.
	if scan.Rows < 49990 || scan.Rows > 50010 || scan.Removed < 49990 || scan.Removed > 50010 {
		t.Errorf("scan = %+v, want 50000 rows kept and removed", scan)
	}
}
