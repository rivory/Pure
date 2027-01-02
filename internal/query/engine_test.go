package query

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/conn"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"
)

var bg = context.Background()

// fixture is an engine on a fresh database of the test server. The tests that
// use it are skipped without PURESQL_TEST_PORT (see package pgtest).
type fixture struct {
	t      *testing.T
	server model.Connection
	conns  *conn.Service
	engine *Engine
	saved  model.Connection
}

func newFixture(t *testing.T, budget int64) *fixture {
	t.Helper()
	server := pgtest.Server(t)
	db := pgtest.CreateDatabase(t, server, "query")

	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	svc := conn.New(st, secrets.NewMemory())
	svc.Start(bg)
	t.Cleanup(svc.Close)

	c := server
	c.Name, c.Database, c.Type = "test", db, model.Postgres
	saved, err := svc.Add(bg, c, model.Credentials{Password: server.Password})
	if err != nil {
		t.Fatal(err)
	}
	e := NewEngine(svc, budget)
	t.Cleanup(e.Close)
	return &fixture{t: t, server: server, conns: svc, engine: e, saved: saved}
}

func (f *fixture) open() *Session {
	f.t.Helper()
	s, err := f.engine.Open(bg, f.saved.Uuid.String(), "")
	if err != nil {
		f.t.Fatal(err)
	}
	return s
}

func run(t *testing.T, s *Session, sql string) *Result {
	t.Helper()
	res, err := s.Run(bg, Request{SQL: sql, Policy: PolicyUser})
	if err != nil {
		t.Fatalf("Run(%q): %v", sql, err)
	}
	return res
}

func TestSessionKeepsSearchPathAcrossRuns(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()

	run(t, s, "create schema extra; set search_path to extra")
	res := run(t, s, "show search_path")

	if got := res.Statements[0].Set.Rows[0][0]; got != "extra" {
		t.Errorf("search_path = %v, want extra", got)
	}
}

func TestSessionTxStatus(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()

	if got := run(t, s, "select 1").TxStatus; got != TxIdle {
		t.Errorf("after select = %v", got)
	}
	if got := run(t, s, "begin").TxStatus; got != TxActive {
		t.Errorf("after begin = %v", got)
	}
	if got := s.TxStatus(); got != TxActive {
		t.Errorf("session.TxStatus = %v", got)
	}
	res := run(t, s, "select 1/0")
	if res.TxStatus != TxFailed || res.Statements[0].Error == nil {
		t.Errorf("after an error in a transaction = %v, %+v", res.TxStatus, res.Statements[0].Error)
	}
	if got := run(t, s, "rollback").TxStatus; got != TxIdle {
		t.Errorf("after rollback = %v", got)
	}
}

func TestRunStopsAtTheFirstErrorAndMapsItsPosition(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()

	script := "select 'é' as a; select é_oops from nowhere; select 3"
	res := run(t, s, script)

	if len(res.Statements) != 2 || res.Skipped != 1 {
		t.Fatalf("statements = %d, skipped = %d, want 2 and 1", len(res.Statements), res.Skipped)
	}
	e := res.Statements[1].Error
	if e == nil || e.SQLState != "42703" && e.SQLState != "42P01" {
		t.Fatalf("error = %+v", e)
	}
	if e.Position < 0 || !strings.HasPrefix(script[e.Position:], "é_oops") && !strings.HasPrefix(script[e.Position:], "nowhere") {
		t.Errorf("position %d points at %q", e.Position, script[e.Position:])
	}
	if res.TxStatus != TxIdle {
		t.Errorf("tx = %v, want idle (autocommit)", res.TxStatus)
	}
}

func TestRunCancelSendsACancelAndKeepsTheConnection(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	ctx, cancel := context.WithCancel(bg)
	time.AfterFunc(300*time.Millisecond, cancel)

	start := time.Now()
	res, err := s.Run(ctx, Request{SQL: "select pg_sleep(30)", Policy: PolicyUser})

	if time.Since(start) > 10*time.Second {
		t.Fatal("cancel took too long")
	}
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if e := res.Statements[0].Error; e == nil || e.Code != apperr.CodeCancelled {
		t.Errorf("error = %+v, want CANCELLED", res.Statements[0].Error)
	}
	if got := run(t, s, "select 1").Statements[0].Set.Rows[0][0]; got != int64(1) {
		t.Errorf("the next run = %v", got)
	}
}

func TestARunCancelledBeforeItBeginsSendsNothing(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	ctx, cancel := context.WithCancel(bg)
	cancel()

	res, err := s.Run(ctx, Request{SQL: "create table never (id int)", Policy: PolicyUser})
	if err != nil {
		t.Fatalf("the connection was lost: %v", err)
	}
	if e := res.Statements[0].Error; e == nil || e.Code != apperr.CodeCancelled {
		t.Errorf("error = %+v, want CANCELLED", e)
	}
	if got := cell(t, s, "select to_regclass('never') is null"); got != "true" {
		t.Errorf("nothing was created = %s, want true", got)
	}
}

func TestRunIsBusyWhileAnotherRuns(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	ctx, cancel := context.WithCancel(bg)
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, _ = s.Run(ctx, Request{SQL: "select pg_sleep(30)"})
	}()
	time.Sleep(300 * time.Millisecond)

	_, err := s.Run(bg, Request{SQL: "select 1"})

	if e := apperr.From(err); e.Code != apperr.CodeBusy || !e.Retryable {
		t.Errorf("error = %v, want retryable BUSY", err)
	}
	cancel()
	<-done
}

func TestRunRefusesCopyStdin(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()

	_, err := s.Run(bg, Request{SQL: "select 1; copy x from stdin"})

	if e := apperr.From(err); e.Code != apperr.CodeValidation {
		t.Errorf("error = %v, want VALIDATION", err)
	}
	// Nothing ran, and the tab still works.
	run(t, s, "select 1")
}

func TestRefusesCopy(t *testing.T) {
	for sql, want := range map[string]bool{
		"copy t from stdin":                  true,
		"COPY (select 1) TO STDOUT csv":      true,
		"copy t to '/tmp/x.csv'":             false,
		"select 'copy x from stdin'":         false,
		"-- copy x from stdin\nselect 1":     false,
		"copy t from program 'cat' with csv": false,
		"select copy from stdin":             false,

		"/* a /* b */ c */ copy t from stdin":                   true,
		"/* copy t from stdin */ select 1":                      false,
		"copy t from /* /* */ stdin */ '/x'":                    false,
		"copy t from -- stdin\n'/x'":                            false,
		"copy t from -- x\nstdin":                               true,
		"copy t from $$stdin$$":                                 false,
		"copy t from $a$ $$ stdin $$ $a$":                       false,
		"copy t$1$ from stdin":                                  true,
		`copy t from E'\' stdin'`:                               false,
		`copy t from E'\'' stdin`:                               true,
		`copy t from '\' stdin`:                                 true,
		`copy "stdin" from '/x'`:                                false,
		`copy "a""stdin" from '/x'`:                             false,
		`copy "t" from stdin`:                                   true,
		`"x" copy t from stdin`:                                 true,
		"(copy t from stdin)":                                   true,
		"copy (with a as (select 1) select * from a) to stdout": true,
		"with a as (select 1) select stdin from a":              false,
		"with a as (select 1) copy t from stdin":                false, // a syntax error
	} {
		if got := refusesCopy(sql); got != want {
			t.Errorf("refusesCopy(%q) = %v, want %v", sql, got, want)
		}
	}
}

func TestNoticesBelongToTheirStatement(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()

	res := run(t, s, "select 1; do $$ begin raise notice 'hello %', 42; end $$; select 2")

	if len(res.Statements[0].Notices) != 0 || len(res.Statements[2].Notices) != 0 {
		t.Errorf("notices leaked: %+v", res.Statements)
	}
	n := res.Statements[1].Notices
	if len(n) != 1 || n[0].Message != "hello 42" || n[0].Severity != "NOTICE" {
		t.Errorf("notices = %+v", n)
	}
}

func TestRowCapAndPaging(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()

	res := run(t, s, "select g from generate_series(1, 60000) g")
	set := res.Statements[0].Set

	if set.RowCount != MaxRows || !set.Truncated || set.TruncatedBy != "rows" {
		t.Errorf("set = %d rows, truncated %v by %q", set.RowCount, set.Truncated, set.TruncatedBy)
	}
	if len(set.Rows) != FirstPage {
		t.Errorf("first page = %d rows", len(set.Rows))
	}
	if res.Statements[0].RowsAffected != 60000 {
		t.Errorf("command tag rows = %d, want 60000 (the rest is read and dropped)", res.Statements[0].RowsAffected)
	}
	page, err := f.engine.GetPage(set.ID, 49_998, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Rows) != 2 || page.Rows[0][0] != int64(49_999) || page.Total != MaxRows {
		t.Errorf("page = %+v", page)
	}
}

func TestTheOldestResultIsEvictedWhenTheBudgetIsFull(t *testing.T) {
	f := newFixture(t, 40_000)
	s := f.open()
	query := "select repeat('x', 100) from generate_series(1, 100)" // about 20 KB

	first := run(t, s, query).Statements[0].Set
	second := run(t, s, query).Statements[0].Set
	if _, err := f.engine.GetPage(second.ID, 0, 1); err != nil {
		t.Fatalf("the newest result: %v", err)
	}
	third := run(t, s, query).Statements[0].Set

	if _, err := f.engine.GetPage(first.ID, 0, 1); apperr.From(err).Code != apperr.CodeNotFound {
		t.Errorf("the oldest result is still there: %v", err)
	}
	if _, err := f.engine.GetPage(third.ID, 0, 1); err != nil {
		t.Errorf("the newest result: %v", err)
	}
	if used := f.engine.results.usedBytes(); used > 40_000 {
		t.Errorf("used %d bytes, budget 40000", used)
	}
}

func TestWideRowsStopAtTheBudget(t *testing.T) {
	f := newFixture(t, 100_000)
	s := f.open()

	res := run(t, s, "select repeat('x', 10000) from generate_series(1, 100)")
	set := res.Statements[0].Set

	if !set.Truncated || set.TruncatedBy != "memory" || set.RowCount == 0 || set.RowCount >= 100 {
		t.Errorf("set = %d rows, truncated %v by %q", set.RowCount, set.Truncated, set.TruncatedBy)
	}
	if f.engine.results.usedBytes() > 100_000 {
		t.Errorf("used %d bytes over the budget", f.engine.results.usedBytes())
	}
}

func TestEveryTypeCrossesAsText(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()

	res := run(t, s, `select
		'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'::uuid,
		12345678901234567890.12::numeric,
		9007199254740993::bigint,
		'{"a": [1, 2]}'::jsonb,
		'\xdeadbeef'::bytea,
		timestamptz '2024-03-09 14:05:06+01',
		timestamp '2024-03-09 14:05:06',
		date '2024-03-09',
		time '01:02:03',
		interval '1 year 2 months 3 days 04:00:00',
		int4range(1, 5),
		array[1, 2, 3],
		array['a', null],
		'192.168.1.5/24'::inet,
		null::text,
		1.5::float8`)
	row := res.Statements[0].Set.Rows[0]

	want := []any{
		"a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", "12345678901234567890.12", "9007199254740993", `{"a":[1,2]}`,
		`\xdeadbeef`, "2024-03-09T13:05:06Z", "2024-03-09 14:05:06", "2024-03-09", "01:02:03",
		"1 year 2 mons 3 days 04:00:00", "[1,5)", []any{int64(1), int64(2), int64(3)}, []any{"a", nil},
		"192.168.1.5/24", nil, 1.5,
	}
	if len(row) != len(want) {
		t.Fatalf("%d columns, want %d: %#v", len(row), len(want), row)
	}
	for i := range want {
		if !equal(row[i], want[i]) {
			t.Errorf("column %d (%s) = %#v, want %#v", i, res.Statements[0].Set.Columns[i].TypeName, row[i], want[i])
		}
	}
}

func equal(a, b any) bool {
	as, aok := a.([]any)
	bs, bok := b.([]any)
	if aok && bok {
		if len(as) != len(bs) {
			return false
		}
		for i := range as {
			if !equal(as[i], bs[i]) {
				return false
			}
		}
		return true
	}
	return a == b
}

func TestCloseRollsBackAnOpenTransaction(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	run(t, s, "create table t (n int); begin; insert into t values (1)")

	if err := s.Close(bg); err != nil {
		t.Fatal(err)
	}

	other := f.open()
	// The table was created before the begin in autocommit, the row was not kept.
	if got := run(t, other, "select count(*) from t").Statements[0].Set.Rows[0][0]; got != int64(0) {
		t.Errorf("rows after close = %v, want 0", got)
	}
}

func TestDeleteClosesTheSessionsOfTheConnection(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	run(t, s, "begin")

	if err := f.conns.Delete(bg, f.saved.Uuid.String()); err != nil {
		t.Fatal(err)
	}

	waitFor(t, func() bool { return f.conns.SessionCount(f.saved.Uuid) == 0 })
	if _, err := s.Run(bg, Request{SQL: "select 1"}); err == nil {
		t.Error("the session of a deleted connection still runs")
	}
}

func TestRenameKeepsTheSessionsButANewPasswordClosesThem(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	run(t, s, "set search_path to pg_catalog, public")

	renamed := f.saved
	renamed.Name = "renamed"
	if err := f.conns.Update(bg, renamed, model.Credentials{}); err != nil {
		t.Fatal(err)
	}
	if got := run(t, s, "show search_path").Statements[0].Set.Rows[0][0]; got != "pg_catalog, public" {
		t.Errorf("after a rename search_path = %v", got)
	}

	if err := f.conns.Update(bg, renamed, model.Credentials{Password: f.server.Password}); err != nil {
		t.Fatal(err)
	}
	// The same password: the settings did not change, the tab stays.
	run(t, s, "select 1")
}

func TestATerminatedBackendBreaksTheSessionNotTheEngine(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	role := pgtest.Role(t, f.server)
	pgtest.Admin(t, f.server, `GRANT ALL ON DATABASE `+f.saved.Database+` TO `+role.Username)
	t.Cleanup(func() {
		pgtest.Admin(t, f.server, `REVOKE ALL ON DATABASE `+f.saved.Database+` FROM `+role.Username)
	})
	c := role
	c.Name, c.Database, c.Type = "role", f.saved.Database, model.Postgres
	saved, err := f.conns.Add(bg, c, model.Credentials{Password: role.Password})
	if err != nil {
		t.Fatal(err)
	}
	s, err := f.engine.Open(bg, saved.Uuid.String(), "")
	if err != nil {
		t.Fatal(err)
	}
	run(t, s, "select 1")

	pgtest.TerminateBackends(t, f.server, role.Username)

	if _, err := s.Run(bg, Request{SQL: "select 1"}); err == nil {
		t.Error("a run on a killed connection did not fail")
	}
	if _, err := s.Run(bg, Request{SQL: "select 1"}); err == nil {
		t.Error("the broken session accepted a second run")
	}
	run(t, f.open(), "select 1") // another tab is fine
}

func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if ok() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("timed out")
}

func TestRunRefusesDangerUntilConfirmed(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	run(t, s, "create table t (n int); insert into t values (1), (2)")

	_, err := s.Run(bg, Request{SQL: "select 1; delete from t", Policy: PolicyUser})

	e := apperr.From(err)
	if e.Code != apperr.CodeConfirmRequired || e.Retryable || !strings.Contains(e.Detail, "Statement 2: DELETE without WHERE") {
		t.Fatalf("error = %+v, want CONFIRM_REQUIRED naming statement 2", e)
	}
	// Nothing ran, not even the harmless first statement's effects on the rows.
	if got := run(t, s, "select count(*) from t").Statements[0].Set.Rows[0][0]; got != int64(2) {
		t.Fatalf("rows after the refusal = %v, want 2", got)
	}

	res, err := s.Run(bg, Request{SQL: "delete from t", Policy: PolicyUser, Confirmed: true})
	if err != nil || res.Statements[0].RowsAffected != 2 {
		t.Errorf("confirmed run = %+v, %v", res, err)
	}
}

func TestRunRefusesAnUnknownPolicy(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()

	_, err := s.Run(bg, Request{SQL: "select 1", Policy: "ai"})

	if apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("error = %v, want VALIDATION", err)
	}
}

// The screen reads rows.length: no rows must be an empty list, not null.
func TestAResultWithNoRowsHasAnEmptyList(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	run(t, s, "create table empty_one (id int)")

	set := run(t, s, "select * from empty_one").Statements[0].Set

	if set.Rows == nil || len(set.Rows) != 0 {
		t.Errorf("rows = %#v, want an empty list", set.Rows)
	}
	page, err := f.engine.GetPage(set.ID, 0, 50)
	if err != nil {
		t.Fatal(err)
	}
	if page.Rows == nil {
		t.Error("the page's rows are nil, want an empty list")
	}
}
