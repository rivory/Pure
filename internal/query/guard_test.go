package query

import (
	"strings"
	"testing"
)

func TestGuardFindsWherelessWrites(t *testing.T) {
	cases := []struct {
		sql  string
		want string // a word of the reason, or "" for safe
	}{
		{"select * from t", ""},
		{"update t set a = 1 where id = 2", ""},
		{"update t set a = 1", "UPDATE"},
		{"delete from t", "DELETE"},
		{"delete from t where id = 1", ""},
		{"DELETE FROM t USING (select id from u where u.x = 1) s", "DELETE"},
		{"delete from t using u where t.id = u.id", ""},
		{"update t set a = (select max(b) from u where u.x = 1)", "UPDATE"},
		{"update t set a = coalesce(a, 0) where current of c", ""},
		{"update t set note = 'where' -- where\n", "UPDATE"},
		{"update t set note = $$ where $$", "UPDATE"},
		{"truncate t", "TRUNCATE"},
		{"drop table t", "DROP"},
		{"drop schema s cascade", "DROP"},
		{"alter table t drop column c", ""},
		{"select * from t for update", ""},
		{"insert into t values (1) on conflict (id) do update set a = 2", ""},
		{"create table c (id int references p on delete cascade)", ""},
		{"grant update, delete on t to r", ""},
		{"with d as (delete from t returning *) select * from d", "DELETE"},
		{"with d as (delete from t where id = 1 returning *) select * from d", ""},
		{"with a as (select 1), d as not materialized (delete from t) select 1", "DELETE"},
		{"with a as (select 1) update t set x = 1", "UPDATE"},
		{"with a as (select 1) update t set x = 1 where id in (select * from a)", ""},
		{"explain delete from t", ""},
		{"explain analyze delete from t", "DELETE"},
		{"explain (analyze, buffers) update t set a = 1", "UPDATE"},
		{"explain (costs off) delete from t", ""},
		{"explain (\"analyze\") delete from t", "DELETE"},
		{"explain (costs off, u&\"analyze\") delete from t", "DELETE"},
		{"delete from \"t\"", "DELETE"},
		{"with \"d\" as (delete from \"t\") select 1", "DELETE"},
		{"explain --\ranalyze delete from t", "DELETE"},
		{"--\rtruncate t", "TRUNCATE"},
		{"delete from t -- \r\n where id = 1", ""},
		{"", ""},
		{"-- only a comment", ""},
	}
	for _, tc := range cases {
		got := statementDangers(tc.sql)
		switch {
		case tc.want == "" && len(got) != 0:
			t.Errorf("%q: unexpected %v", tc.sql, got)
		case tc.want != "" && (len(got) != 1 || !strings.Contains(got[0], tc.want)):
			t.Errorf("%q: got %v, want one about %s", tc.sql, got, tc.want)
		}
	}
}

func TestDangersNumbersTheStatements(t *testing.T) {
	got := Dangers(Split("select 1; delete from t; update u set a = 1 where b = 2; truncate v"))

	if len(got) != 2 || got[0].Index != 1 || got[1].Index != 3 {
		t.Fatalf("dangers = %+v", got)
	}
	want := "Statement 2: DELETE without WHERE affects every row\nStatement 4: TRUNCATE removes every row of the table"
	if d := confirmDetail(got); d != want {
		t.Errorf("detail = %q, want %q", d, want)
	}
}

// Every scanner ends a comment where PostgreSQL does.
func TestACarriageReturnEndsALineComment(t *testing.T) {
	for _, sql := range []string{"explain --\ranalyze delete from t", "select 1; --\rdelete from t"} {
		if got := NotReads(Split(sql)); len(got) != 1 {
			t.Errorf("%q passes as a read: %v", sql, got)
		}
	}
	if !refusesCopy("copy t --\rfrom stdin") {
		t.Error("COPY FROM STDIN is not seen after a comment")
	}
	if readsOneTable("select * from t --\r, u") {
		t.Error("a second table is not seen after a comment")
	}
	if !changesSchema("--\rdrop table t") {
		t.Error("DROP is not seen after a comment")
	}
}

func FuzzGuard(f *testing.F) {
	for _, seed := range []string{"delete from t", "with a as (", "explain (", "((((", "))))", "with", "update", "$$", "'"} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, sql string) {
		_ = Dangers(Split(sql))
	})
}
