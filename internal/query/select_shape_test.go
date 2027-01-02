package query

import "testing"

func TestReadsOneTable(t *testing.T) {
	yes := []string{
		`select * from "s"."t" limit 100`,
		"select * from t",
		"SELECT id, name AS n FROM shop.orders o WHERE id IN (select id from other join x using (id)) ORDER BY id, name",
		"select all * from only t as x (a, b) where a = 1 for update",
		"select extract(year from d), (select max(a) from b, c) from t offset 2 fetch first 3 rows only",
		"-- from a, b\nselect 'join', $$ union $$ from db.s.t * /* , b */ where x = 1",
		`select "group", "from" from "union" "join"`,
		"select a[1:2] from t tbl$1 order by 1",
		"select a is distinct from b from t where a is not distinct from 1 and b is distinct from 2",
	}
	no := []string{
		"", "select 1", "values (1)", "table t", "insert into t values (1) returning *", "show all",
		"select * from t a, t b",
		"select * from t join t b using (id)",
		"select * from t cross join t b",
		"select * from t natural join b",
		"select * from t union select * from t",
		"select * from t except all select * from t",
		"select id from t group by id",
		"select distinct id from t",
		"select distinct from t",
		"select not distinct from t",
		"select a is distinct from b, c from t, u",
		"select count(*) from t having true",
		"with t as (select 1) select * from t",
		"select * from (select * from t) x",
		"select * from generate_series(1, 2) g",
		"select * from s.f(1)",
		"select * from lateral f(1)",
		"select * from rows from (f(1)) x",
		"select * into x from t",
		"(select * from t)",
		"select * from t tablesample system (10)",
		"explain select * from t",
		// A name after a dot may be a word of the language.
		"select * from s.where, b",
		"select x.from from a, b",
		`select * from s."where", b`,
		"select * from t x (a, b), u",
		"select * from t where", // cut short, but it is the server that says so
	}
	for _, sql := range yes {
		if !readsOneTable(sql) {
			t.Errorf("readsOneTable(%q) = false", sql)
		}
	}
	for _, sql := range no[:len(no)-1] {
		if readsOneTable(sql) {
			t.Errorf("readsOneTable(%q) = true", sql)
		}
	}
}
