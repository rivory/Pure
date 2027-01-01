package query

import (
	"pureSQL/internal/model"
	"testing"

	"pureSQL/internal/apperr"
)

func TestOnlyReadsAreLeftAlone(t *testing.T) {
	reads := []string{
		"select 1", "  -- delete\n select 'insert'", "(select 1) union (select 2)",
		"with a as (select 1) select * from a", "select * from t for update",
		"select * from t for no key update", "values (1)", "table t", "table \"t\"", "select \"update\" from t for update of \"t\"", "show all",
		"explain delete from t", "explain analyze select 1", "begin", "commit",
		"rollback to savepoint a", "savepoint a",
	}
	writes := []string{
		"insert into t values (1)", "update t set a = 1 where id = 1", "create table t ()",
		"select 1 into t", "with a as (delete from t returning *) select * from a",
		"explain analyze delete from t", "explain (\"analyze\") delete from t where id = 1",
		"explain /* x */ (buffers, analyze) insert into t values (1)", "explain analyze verbose update t set a = 1 where id = 1", "do $$ begin end $$", "call p()", "grant select on t to u",
		"set default_transaction_read_only = off", "copy t from '/tmp/x'", "vacuum",
	}
	for _, sql := range reads {
		if got := NotReads(Split(sql)); len(got) != 0 {
			t.Errorf("%q should be a read", sql)
		}
	}
	for _, sql := range writes {
		if got := NotReads(Split(sql)); len(got) != 1 {
			t.Errorf("%q should be asked about", sql)
		}
	}
}

func TestAProductionConnectionAsksBeforeItWrites(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	c := f.saved
	c.Production = true
	if err := f.conns.Update(bg, c, model.Credentials{}); err != nil {
		t.Fatal(err)
	}
	s := f.open()

	_, err := s.Run(bg, Request{SQL: "select 1; create table t ()", Policy: PolicyUser})
	e := apperr.From(err)
	if err == nil || e.Code != apperr.CodeConfirmProduction {
		t.Fatalf("got %v, want the production question", err)
	}
	if want := "Statement 2: is not a read, and this connection is production"; e.Detail != want {
		t.Errorf("detail = %q, want %q", e.Detail, want)
	}
	run(t, s, "select 1")
	if _, err := s.Run(bg, Request{SQL: "create table t ()", Policy: PolicyUser, Confirmed: true}); err != nil {
		t.Errorf("confirmed: %v", err)
	}
}
