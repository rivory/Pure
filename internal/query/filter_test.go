package query

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"pureSQL/internal/pgtest"
)

// filtered is the SQL that Filter gives for a cell of a set that sql gave.
func filtered(t *testing.T, s *Session, sql string, set *ResultSet, row, column int, kind string) string {
	t.Helper()
	got, err := s.Filter(bg, FilterChange{SQL: sql, Kind: kind, ResultID: set.ID, Row: row, Column: column})
	if err != nil {
		t.Fatalf("%s row %d, column %d of %q: %v", kind, row, column, sql, err)
	}
	return got
}

func rowsOf(t *testing.T, s *Session, sql string) *ResultSet {
	t.Helper()
	st := run(t, s, sql).Statements[0]
	if st.Error != nil {
		t.Fatalf("%s: %s", sql, st.Error.Message)
	}
	return st.Set
}

// ids runs a query and gives its first column.
func ids(t *testing.T, s *Session, sql string) string {
	t.Helper()
	out := []string{}
	for _, row := range rowsOf(t, s, sql).Rows {
		out = append(out, fmt.Sprint(row[0]))
	}
	slices.Sort(out)
	return strings.Join(out, " ")
}

// Values of each type that can be filtered by, as SQL: each is another value than
// the one before.
var filterValues = []struct{ name, column, a, b, where string }{
	{"bool", "bool", "true", "false", "c = 'true'"},
	{"int2", "int2", "-1", "2", "c = '-1'"},
	{"int4", "int4", "1", "2", "c = '1'"},
	{"int8", "int8", "9223372036854775807", "9223372036854775806", "c = '9223372036854775807'"},
	{"oid", "oid", "4294967295", "1", ""},
	{"float4", "float4", "0.1", "0.2", ""},
	{"float8", "float8", "0.1", "1e300", "c = '0.1'"},
	{"float8 special", "float8", "'Infinity'", "'NaN'", ""},
	{"float8 minus", "float8", "'-Infinity'", "-1e-300", ""},
	{"numeric", "numeric", "12345678901234567890.1200", "'NaN'", "c = '12345678901234567890.1200'"},
	{"numeric special", "numeric", "'Infinity'", "1e-30", ""},
	{"text", "text", "'paid'", "''", "c = 'paid'"},
	{"varchar", "varchar(8)", "'paid'", "'paid '", "c::text = 'paid'"},
	{"bpchar", "char(4)", "'ab'", "'abc'", "c = 'ab  '"},
	{"name", "name", "'a b'", "'c'", "c = 'a b'"},
	{"uuid", "uuid", "'00000000-0000-0000-0000-00000000000a'", "'00000000-0000-0000-0000-00000000000b'", ""},
	{"date", "date", "'2026-01-02'", "'0044-03-15'", "c = '2026-01-02'"},
	{"date far", "date", "'infinity'", "'12026-01-02'", ""},
	{"date minus", "date", "'-infinity'", "'0001-01-01'", ""},
	{"timestamp", "timestamp", "'2026-01-02 03:04:05.000006'", "'2026-01-02 03:04:05'", "c = '2026-01-02 03:04:05.000006'"},
	{"timestamp far", "timestamp", "'infinity'", "'12026-01-02 03:04:05'", ""},
	{"timestamptz", "timestamptz", "'2026-01-02 03:04:05.000006+02'", "'2026-01-02 03:04:05+02'", "c = '2026-01-02T01:04:05.000006Z'"},
	{"timestamptz far", "timestamptz", "'-infinity'", "'12026-01-02 03:04:05+02'", ""},
	{"time", "time", "'24:00'", "'01:02:03.5'", "c = '24:00:00'"},
	{"inet", "inet", "'10.0.0.1'", "'10.0.0.1/8'", ""},
	{"cidr", "cidr", "'10.0.0.0/8'", "'2001:db8::/32'", "c::inet = '10.0.0.0/8'"},
	{"macaddr", "macaddr", "'08:00:2b:01:02:03'", "'08:00:2b:01:02:04'", ""},
	{"enum", "mood", "'very good'", "'bad'", "c::text = 'very good'"},
	{"citext", "ext.citext", "'One'", "'two'", "c::text = 'One'"},
	{"domain", "positive", "1", "2", "c::int4 = '1'"},
	{"domain of varchar", "code", "'a'", "'b'", "c::text = 'a'"},
	{"domain of an enum", "humour", "'very good'", "'bad'", "c::text = 'very good'"},
}

const filterTypes = `create schema if not exists ext; create extension citext schema ext;
	create type mood as enum ('very good', 'bad'); create domain positive as int4 check (value > 0);
	create domain code as varchar(4); create domain humour as mood`

// checkFilterValues filters by each value of each type, and by NULL.
func checkFilterValues(t *testing.T, s *Session, plain bool) {
	for i, v := range filterValues {
		t.Run(v.name, func(t *testing.T) {
			sql := fmt.Sprintf("select id, c as shown from f.t%d order by id", i)
			set := rowsOf(t, s, sql)
			if !set.Columns[1].Filterable {
				t.Fatal("not filterable")
			}
			for row, want := range []string{"1", "2", "3"} {
				include := filtered(t, s, sql, set, row, 1, FilterInclude)
				if got := ids(t, s, include); got != want {
					t.Errorf("%s\n gives %q, want %q", include, got, want)
				}
				exclude := filtered(t, s, sql, set, row, 1, FilterExclude)
				if got, want := ids(t, s, exclude), []string{"2 3", "1 3", "1 2"}[row]; got != want {
					t.Errorf("%s\n gives %q, want %q", exclude, got, want)
				}
				if row == 0 && plain && v.where != "" && Conditions(include)[0] != v.where {
					t.Errorf("condition = %s, want %s", Conditions(include)[0], v.where)
				}
			}
		})
	}
}

func createFilterTables(t *testing.T, s *Session) {
	t.Helper()
	must(t, s, filterTypes+"; create schema f")
	for i, v := range filterValues {
		must(t, s, fmt.Sprintf("create table f.t%d (id int, c %s); insert into f.t%d values (1, %s), (2, %s), (3, null)", i, v.column, i, v.a, v.b))
	}
}

func TestFilterByEachType(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	createFilterTables(t, s)
	checkFilterValues(t, s, true)

	// The settings of the session that change how a value is read.
	must(t, s, "set datestyle to 'SQL, DMY'; set timezone to 'Asia/Kolkata'; set extra_float_digits to 0; set standard_conforming_strings to off")
	checkFilterValues(t, s, true)
}

// Another role's = in public must not run, whatever the types and the path.
func TestFilteringRunsNothingFromPublic(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	createFilterTables(t, s)
	pgtest.Shadow(t, f.server, f.saved.Database, "numeric", "float4", "float8", "uuid", "date", "timestamp", "timestamptz",
		"time", "inet", "cidr", "macaddr", "public.mood", "ext.citext", "public.positive", "public.code", "public.humour")

	checkFilterValues(t, s, true)

	// The user looks in public first: then every operator names its schema. The
	// statements of the test are kept as plain as the test needs.
	must(t, s, "set search_path to public, pg_catalog")
	t.Run("public first", func(t *testing.T) { checkFilterValues(t, s, false) })
	sql := "select id, c from f.t12"
	set := rowsOf(t, s, sql)
	if got, want := filtered(t, s, sql, set, 0, 1, FilterExclude), sql+" where (c::pg_catalog.text OPERATOR(pg_catalog.=) 'paid') is not true"; got != want {
		t.Errorf("exclude = %s\nwant %s", got, want)
	}
}

func TestFilterByHostileText(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	values := []string{
		"'", "''", `\`, `\'`, `'\`, `\\'; drop table t; --`, "' or true --", "a\nb", "a\r\nb", "\r", "a\tb", "$$", "$a$ x $a$",
		"/*", "*/ --", ";", "%_", " lead", "trail ", "é😀", `"`, `E'\''`, "where", "x and y",
	}
	must(t, s, `create table t (id int, "a ""B" text)`)
	for i, v := range values {
		if _, err := s.cs.Conn.Exec(bg, "insert into t values ($1, $2)", i, v); err != nil {
			t.Fatal(err)
		}
	}
	for _, setting := range []string{"on", "off"} {
		must(t, s, "set standard_conforming_strings to "+setting)
		sql := `select * from t where "a ""B" <> 'none' order by id;`
		set := rowsOf(t, s, sql)
		for i, v := range values {
			got := filtered(t, s, sql, set, i, 1, FilterInclude)
			if strings.Contains(got, "\r") {
				t.Errorf("%q has a line break the editor changes", got)
			}
			if rows := ids(t, s, got); rows != fmt.Sprint(i) {
				t.Errorf("%s: %q gives rows %q, want %d:\n%s", setting, v, rows, i, got)
			}
			// What was written is read back, and can be taken away.
			if c := Conditions(got); len(c) != 2 {
				t.Errorf("conditions of %s = %q", got, c)
			}
			back, err := s.Filter(bg, FilterChange{SQL: got, Kind: FilterRemove, Condition: 1})
			if err != nil || back != sql {
				t.Errorf("removed = %q, %v", back, err)
			}
		}
	}
}

// A filter gives the rows of the query that have the value, whatever its WHERE.
func TestFilterKeepsTheMeaningOfTheQuery(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	must(t, s, `create table t (id serial, a int, b int, "and" int);
		insert into t (a, b, "and") select x, y, z from generate_series(0, 3) x, generate_series(0, 3) y, generate_series(0, 3) z`)
	for _, where := range []string{
		"", "where a = 1", "where a = 1 or b = 2", "where a = 1 or b = 2 and a = 2", "where (a = 1 or b = 2)",
		"where not a = 1 or b = 2", "where a between 1 and 2 or b = 0", "where a between 1 and 2",
		"where case when a = 1 and b = 1 or b = 3 then true else a = 2 end", "where t.and = 1 or a = 1",
		"where a = 1. or b = 2", "where a = 1e0 or b = 2 -- or a = 3\n", "where a = any('{1,2}') or exists (select where t.b = 1)",
		"where a is distinct from 1 or b is null", "where a in (1, 2) is true or b = 1", "where /* x */ a = 1 or b = 1 /* and */",
		"where a = $$1$$ or b = E'\\x31'", "where a + b = 3 or (a, b) = (1, 1)",
	} {
		for _, tail := range []string{"", ";", " order by id", "\nlimit 100", " for update", " -- x", " fetch first 100 rows only"} {
			sql := "select id, b from t " + where + tail
			set := rowsOf(t, s, sql)
			for _, kind := range []string{FilterInclude, FilterExclude} {
				want := []string{}
				for _, row := range set.Rows {
					if (row[1] == set.Rows[0][1]) == (kind == FilterInclude) {
						want = append(want, fmt.Sprint(row[0]))
					}
				}
				slices.Sort(want)
				got := filtered(t, s, sql, set, 0, 1, kind)
				if rows := ids(t, s, got); rows != strings.Join(want, " ") {
					t.Errorf("%q\n became %q\n rows %s\n want %s", sql, got, rows, want)
				}
			}
		}
	}
}

func TestFilterIsOffered(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()
	must(t, s, filterTypes+`; create type pair as (x int, y int);
		create table t (id int primary key, n text, j jsonb, b bytea, a int[], r int4range, m mood[], i interval, p pair, x xml);
		insert into t values (1, 'a', '{}', 'x', '{1}', '[1,2)', '{bad}', '1 day', '(1,2)', '<a/>');
		create view v as select id, n from t; create table nokey (n text); insert into nokey values ('a');
		create materialized view mv as select n from t`)
	offered := func(sql string) string {
		out := []string{}
		res := run(t, s, sql)
		for _, c := range res.Statements[len(res.Statements)-1].Set.Columns {
			if c.Filterable {
				out = append(out, c.Name)
			}
		}
		return strings.Join(out, " ")
	}
	for sql, want := range map[string]string{
		"select * from t":                             "id n",
		"select ctid, n as shown, n || 'x' from t":    "shown",
		"select * from v":                             "id n",
		"select * from mv":                            "n",
		"select * from nokey":                         "n",
		"select relname from pg_catalog.pg_class":     "relname",
		"select * from t x (one, two)":                "",
		"select t.n from t join v using (id)":         "",
		"select n from t group by n":                  "",
		"select 1; select n from t":                   "",
		"with v as (select * from t) select * from v": "",
	} {
		if got := offered(sql); got != want {
			t.Errorf("%s: %q, want %q", sql, got, want)
		}
	}

	for _, sql := range []string{"select n from v", "select n as shown from nokey"} {
		set := rowsOf(t, s, sql)
		if got, want := filtered(t, s, sql, set, 0, 0, FilterInclude), sql+" where n = 'a'"; got != want {
			t.Errorf("%q, want %q", got, want)
		}
	}
}

func TestFilterRefuses(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create type pair as (x int); create table t (id int, n text, j jsonb, d date, p pair);
		insert into t values (1, 'a', '{}', '0044-03-15 BC', '(1)'), (2, repeat('x', 20000), null, null, null)`)
	sql := "select * from t order by id"
	set := rowsOf(t, s, sql)
	refused := func(name string, s *Session, change FilterChange, want string) {
		t.Helper()
		if got, err := s.Filter(bg, change); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %q, %v, want an error with %q", name, got, err, want)
		}
	}
	cell := func(row, column int) FilterChange {
		return FilterChange{SQL: sql, Kind: FilterInclude, ResultID: set.ID, Row: row, Column: column}
	}
	refused("json", s, cell(0, 2), "cannot be filtered by j")
	refused("before Christ", s, cell(0, 3), "before Christ")
	refused("a long text", s, cell(1, 1), "too long")
	refused("no row", s, cell(2, 1), "not in the result")
	refused("no column", s, cell(0, 9), "not in the result")
	refused("another session", f.open(), cell(0, 1), "discarded")
	other := cell(0, 1)
	other.SQL = "select * from t join t u using (id)"
	refused("a join", s, other, "plain SELECT")
	other.SQL = "select * from t x (a, b)"
	refused("other names", s, other, "other names")
	refused("no kind", s, FilterChange{SQL: sql, Kind: "x"}, "Unknown kind")

	// A transaction: it works in an open one, and not in a failed one.
	must(t, s, "begin")
	open := rowsOf(t, s, sql)
	change := cell(0, 4)
	change.ResultID = open.ID
	refused("a type only the server knows", s, change, "the type of p")
	if got := filtered(t, s, sql, open, 0, 1, FilterInclude); got != "select * from t where n = 'a' order by id" {
		t.Errorf("in a transaction: %q", got)
	}
	run(t, s, "select 1/0")
	refused("a failed transaction", s, cell(0, 1), "Roll it back")
	must(t, s, "rollback")

	must(t, s, "alter table t rename n to m")
	if got := filtered(t, s, sql, set, 0, 1, FilterInclude); !strings.Contains(got, "where m = 'a'") {
		t.Errorf("after a rename: %q", got)
	}
	must(t, s, "alter table t drop m")
	refused("a column that is gone", s, cell(0, 1), "was changed")
}
