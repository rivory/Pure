package query

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/model"
)

// must runs a script that may change data in bulk, and stops the test when it fails.
func must(t *testing.T, s *Session, sql string) {
	t.Helper()
	res, err := s.Run(bg, Request{SQL: sql, Confirmed: true})
	if err != nil {
		t.Fatalf("Run(%q): %v", sql, err)
	}
	for _, st := range res.Statements {
		if st.Error != nil {
			t.Fatalf("Run(%q): %s", sql, st.Error.Message)
		}
	}
}

func ptr(s string) *string { return &s }

func update(set *ResultSet, row, column int, value string) Change {
	return Change{ResultID: set.ID, Row: row, Kind: ChangeUpdate, Set: []CellChange{{Column: column, Value: &value}}}
}

func remove(set *ResultSet, row int) Change {
	return Change{ResultID: set.ID, Row: row, Kind: ChangeDelete}
}

func applied(t *testing.T, s *Session, set ChangeSet) *ApplyResult {
	t.Helper()
	res, err := s.Apply(bg, set, false)
	if err != nil {
		t.Fatalf("Apply: %v", err)
	}
	if !res.Applied || res.Failed != nil {
		t.Fatalf("not applied: %+v", res.Failed)
	}
	return res
}

// refused applies a change set that fails once started, and checks that the
// session is left as it was.
func refused(t *testing.T, s *Session, set ChangeSet, index int, code string) *ApplyFailed {
	t.Helper()
	res, err := s.Apply(bg, set, false)
	if err != nil {
		t.Fatalf("Apply: %v", err)
	}
	if res.Applied || res.Failed == nil || res.Failed.Code != code || res.Failed.Index != index {
		t.Fatalf("result = %+v, failed = %+v, want %s for change %d", res, res.Failed, code, index)
	}
	if got := run(t, s, "select 1").TxStatus; got != TxIdle {
		t.Fatalf("the session is %s after a failure", got)
	}
	return res.Failed
}

// cell reads one value as text on another connection.
func (f *fixture) cell(sql string) string {
	f.t.Helper()
	s := f.open()
	defer func() { _ = s.Close(bg) }()
	res := run(f.t, s, sql)
	if e := res.Statements[0].Error; e != nil {
		f.t.Fatalf("%q: %s", sql, e.Message)
	}
	rows := res.Statements[0].Set.Rows
	if len(rows) == 0 {
		return "(no row)"
	}
	if rows[0][0] == nil {
		return "(null)"
	}
	return fmt.Sprint(rows[0][0])
}

func read(t *testing.T, s *Session, sql string) *ResultSet {
	t.Helper()
	set := run(t, s, sql).Statements[0].Set
	if set.Edit.Reason != "" {
		t.Fatalf("%q cannot be edited: %s", sql, set.Edit.Reason)
	}
	return set
}

func TestApplyWritesTheRowsNamed(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create table t (a int, b text, name text, n int, primary key (b, a));
		insert into t values (1, 'x', 'one', 1), (1, 'y', 'two', 2), (2, 'x', 'three', 3), (2, 'y', 'four', 4)`)
	set := read(t, s, "select n, name, a, b from t order by n desc")

	c := ChangeSet{Changes: []Change{
		{ResultID: set.ID, Row: 3, Kind: ChangeUpdate, Set: []CellChange{{Column: 1, Value: ptr("O'Hara\n\\")}, {Column: 0, Value: nil}}},
		remove(set, 1),
	}}
	r, err := s.Preview(c)
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Tables) != 1 || r.Tables[0] != (ReviewTable{Table: "public.t", Updates: 1, Deletes: 1}) {
		t.Errorf("tables = %+v", r.Tables)
	}
	// In the order of the result, with the place in the change set.
	if r.Changes[0].Index != 1 || r.Changes[0].Kind != ChangeDelete || len(r.Changes[0].Cells) != 4 {
		t.Errorf("first change = %+v", r.Changes[0])
	}
	if u := r.Changes[1]; *u.Key[0].Before != "x" || *u.Key[1].Before != "1" || *u.Cells[0].Before != "one" || *u.Cells[0].After != "O'Hara\n\\" || u.Cells[1].After != nil {
		t.Errorf("second change = %+v", u)
	}
	want := "BEGIN;\n\nDELETE FROM public.t\nWHERE b = 'x' AND a = 2;\n\nUPDATE public.t\nSET name = 'O''Hara\n\\', n = NULL\nWHERE b = 'x' AND a = 1 AND name = 'one' AND n = 1;\n\nCOMMIT;"
	if r.SQL != want {
		t.Errorf("sql = %s\nwant %s", r.SQL, want)
	}
	if got := f.cell("select count(*) from t"); got != "4" {
		t.Fatalf("Preview wrote: %s rows", got)
	}

	res := applied(t, s, c)

	if res.Updated != 1 || res.Deleted != 1 {
		t.Errorf("result = %+v", res)
	}
	got := f.cell("select string_agg(concat_ws(':', a, b, name, n), '|' order by a, b) from t")
	if got != "1:x:O'Hara\n\\|1:y:two:2|2:y:four:4" {
		t.Errorf("rows = %q", got)
	}
	// The rows on screen are the old ones: the same change again is a conflict.
	refused(t, s, c, 1, apperr.CodeConflict)
}

func TestTheSQLOfAReviewDoesTheSame(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create table t (id numeric primary key, at timestamptz, b bytea, j json, i int);
		insert into t values (1.50, '2024-01-02 03:04:05.6+07', '\x00ff', '{"a": 1}', 7)`)
	set := read(t, s, "select * from t")
	r, err := s.Preview(ChangeSet{Changes: []Change{{ResultID: set.ID, Kind: ChangeUpdate, Set: []CellChange{
		{Column: 1, Value: ptr("2025-01-01 00:00:00Z")}, {Column: 2, Value: ptr(`\x01`)}, {Column: 3, Value: ptr(`{"b": 2}`)}, {Column: 4, Value: ptr("8")},
	}}}})
	if err != nil {
		t.Fatal(err)
	}
	if n := run(t, s, r.SQL).Statements[0].RowsAffected; n != 1 {
		t.Errorf("%s\nchanged %d rows", r.SQL, n)
	}
	if got := f.cell(`select concat_ws(' ', b, j, i) from t`); got != `\x01 {"b": 2} 8` {
		t.Errorf("row = %s", got)
	}
}

func TestEmptyTextIsNotNull(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, "create table t (id int primary key, a text, b text not null); insert into t values (1, 'x', 'y'), (2, null, 'y'), (3, '', 'y')")
	set := read(t, s, "select * from t order by id")

	applied(t, s, ChangeSet{Changes: []Change{
		update(set, 0, 1, ""),
		{ResultID: set.ID, Row: 2, Kind: ChangeUpdate, Set: []CellChange{{Column: 1}}},
	}})

	if got := f.cell("select string_agg(coalesce('<' || a || '>', 'NULL'), ' ' order by id) from t"); got != "<> NULL NULL" {
		t.Errorf("a = %s", got)
	}
	_, err := s.Apply(bg, ChangeSet{Changes: []Change{{ResultID: set.ID, Kind: ChangeUpdate, Set: []CellChange{{Column: 2}}}}}, false)
	if apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("NULL in a NOT NULL column = %v", err)
	}

	// NULL and '' are told apart when the row is compared too.
	set = read(t, s, "select * from t order by id")
	must(t, f.open(), "update t set a = '' where id = 2")
	refused(t, s, ChangeSet{Changes: []Change{update(set, 1, 1, "new")}}, 0, apperr.CodeConflict)
}

func TestEveryTypeCanBeEdited(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create type mood as enum ('sad', 'glad');
		create domain short as varchar(3) check (value <> 'bad');
		create domain shorter as short;
		create type pair as (a int, b varchar(3));
		set timezone to 'Asia/Tokyo'`)

	long := strings.Repeat("ab", 2000)
	for i, tc := range []struct{ typ, before, after, text string }{
		// text is what CellText gives for before, when it differs.
		{"numeric", "12345678901234567890.120", "0.10", ""},
		{"numeric(6,2)", "10.50", "1234.56", ""},
		{"numeric", "NaN", "Infinity", ""},
		{"smallint", "1", "-32768", ""},
		{"bigint", "9007199254740993", "9223372036854775807", ""},
		{"real", "0.1", "1e+20", ""},
		{"double precision", "0.1", "NaN", ""},
		{"boolean", "true", "false", ""},
		{"timestamptz", "2024-03-09 14:05:06.123456+00", "infinity", "2024-03-09 23:05:06.123456+09"},
		{"timestamp", "0044-03-15 10:00:00 BC", "2024-01-01 00:00:00", ""},
		{"date", "2024-02-29", "0001-01-01", ""},
		{"time", "10:20:30", "24:00:00", ""},
		{"timetz", "10:20:30+02", "11:20:30-05", ""},
		{"interval", "1 year -2 days +03:00:00", "00:00:01", "1 year -2 days +03:00:00"},
		{"json", `{"b": 1,  "a": [1, null]}`, `{"b":2, "b":3}`, ""},
		{"jsonb", `{"a": 12345678901234567890.10}`, `null`, ""},
		{"xml", "<a>1</a>", "<b/>", ""},
		{"int[]", "{1,NULL,3}", "{}", ""},
		{"text[]", `{"a b",NULL,"NULL","q\"x"}`, `{{a,b},{c,d}}`, ""},
		{"varchar(3)[]", `{abc}`, `{x,yz}`, ""},
		{"mood[]", `{sad,glad}`, `{glad}`, ""},
		{"bytea", `\x` + long, `\x00ff`, ""},
		{"uuid", "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", "00000000-0000-0000-0000-000000000001", ""},
		{"mood", "sad", "glad", ""},
		{"short", "abc", "xyz", ""},
		{"shorter", "abc", "xyz", ""},
		{"varchar(3)", "é€x", "abc", ""},
		{"char(5)", "ab", "xyz", ""},
		{"text", " spaced\t\n", "\u00a0", ""},
		{"int4range", "[1,5)", "empty", ""},
		{"tstzrange", `["2024-01-01 09:00:00+09","2024-01-02 09:00:00+09")`, "(,)", ""},
		{"int4multirange", "{[1,3),[5,7)}", "{}", ""},
		{"inet", "192.168.1.5/24", "::1", ""},
		{"macaddr", "08:00:2b:01:02:03", "08:00:2b:01:02:04", ""},
		{"point", "(1.5,2)", "(0,0)", ""},
		{"money", "$1,234.50", "$0.01", ""},
		{"bit(3)", "101", "010", ""},
		{"varbit(4)", "1", "1111", ""},
		{"tsvector", "'a' 'b':1", "'c'", ""},
		{"pair", "(1,abc)", `(,"x")`, ""},
		{`"char"`, "a", "b", ""},
		{"name", "abc", "def", ""},
		{"regclass", "pg_class", "pg_type", ""},
		{"oid", "42", "4294967295", ""},
	} {
		t.Run(tc.typ, func(t *testing.T) {
			table := fmt.Sprintf("t%d", i)
			quoted := strings.ReplaceAll(tc.before, "'", "''")
			must(t, s, fmt.Sprintf("create table %s (id int primary key, v %s, other int default 1); insert into %s values (1, '%s'), (2, '%s')", table, tc.typ, table, quoted, quoted))
			set := read(t, s, "select * from "+table+" order by id")

			got, err := s.CellText(bg, set.ID, 0, 1)
			if err != nil {
				t.Fatal(err)
			}
			want := tc.text
			if want == "" {
				want = tc.before
			}
			if got != want {
				t.Errorf("CellText = %q, want %q", got, want)
			}

			// What the editor starts from writes the same value back, the other
			// row is left alone, and a deleted row compares every column.
			applied(t, s, ChangeSet{Changes: []Change{update(set, 0, 1, got)}})
			if same := run(t, s, "select a.v::text = b.v::text from "+table+" a, "+table+" b where a.id = 1 and b.id = 2").Statements[0].Set.Rows[0][0]; same != true {
				t.Error("writing the text back changed the value")
			}
			applied(t, s, ChangeSet{Changes: []Change{update(set, 0, 1, tc.after), remove(set, 1)}})
			left := run(t, s, fmt.Sprintf("select v::text = '%s'::%s::text, (select count(*) from %s) from %s", strings.ReplaceAll(tc.after, "'", "''"), tc.typ, table, table)).Statements[0].Set.Rows[0]
			if left[0] != true || left[1] != int64(1) {
				t.Errorf("after = %v", left)
			}
		})
	}
}

func TestAValueTooLongIsRefusedNotCut(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create domain dv as varchar(3); create domain db as bit(3); create domain ddv as dv;
		create table t (id int primary key, a bit(3), b char(3), c varchar(3), d dv, e db, f ddv,
			g varchar(3)[], h varbit(3), i name, j "char", k bit, l char, m dv[]);
		insert into t (id) values (1)`)
	set := read(t, s, "select * from t")

	for column, value := range map[int]string{
		1: "1010", 2: "abcd", 3: "abcd", 4: "abcd", 5: "1010", 6: "abcd", 7: "{abcd}", 8: "1010",
		9: strings.Repeat("x", 64), 10: "ab", 11: "10", 12: "ab", 13: "{abcd}",
	} {
		res, err := s.Apply(bg, ChangeSet{Changes: []Change{update(set, 0, column, value)}}, false)
		if err == nil && res.Applied {
			t.Errorf("column %s took %q as %q", set.Columns[column].Name, value, f.cell("select "+set.Columns[column].Name+"::text from t"))
		}
	}
	// Spaces at the end would be cut by the database.
	if _, err := s.Apply(bg, ChangeSet{Changes: []Change{update(set, 0, 3, "abc ")}}, false); apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("spaces past the end = %v", err)
	}
	if got := f.cell("select to_jsonb(t) - 'id' = jsonb_object_agg(key, null) from t, jsonb_each(to_jsonb(t) - 'id') group by t.*"); got != "true" {
		t.Error("something was written")
	}
}

func TestSomeoneElseChangedTheRow(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s, other := f.open(), f.open()
	must(t, s, "create table t (id int primary key, a text, b float8, j jsonb); insert into t select g, 'a', 0.1, '{\"n\": 1.0}' from generate_series(1, 4) g")
	set := read(t, s, "select * from t order by id")
	must(t, other, "update t set j = '{\"n\": 1.00}' where id = 1; update t set a = 'other' where id = 2; delete from t where id = 3")

	// Another cell of the row changed: an update of a different one goes on.
	applied(t, s, ChangeSet{Changes: []Change{update(set, 1, 2, "5")}})
	// The cell itself.
	failed := refused(t, s, ChangeSet{Changes: []Change{update(set, 3, 1, "mine"), update(set, 1, 1, "mine")}}, 1, apperr.CodeConflict)
	if failed.Message != msgRowChanged {
		t.Errorf("message = %q", failed.Message)
	}
	// A difference the grid does not show.
	refused(t, s, ChangeSet{Changes: []Change{update(set, 0, 3, "{}")}}, 0, apperr.CodeConflict)
	// A delete looks at all that was shown.
	refused(t, s, ChangeSet{Changes: []Change{remove(set, 1)}}, 0, apperr.CodeConflict)
	// The row is gone.
	refused(t, s, ChangeSet{Changes: []Change{update(set, 2, 1, "mine")}}, 0, apperr.CodeConflict)

	if got := f.cell("select string_agg(a, ',' order by id) from t"); got != "a,other,a" {
		t.Errorf("rows = %s", got)
	}
	if _, err := s.CellText(bg, set.ID, 1, 1); apperr.From(err).Code != apperr.CodeConflict {
		t.Errorf("CellText of a changed cell = %v", err)
	}
}

func TestAChangeWaitsForTheRowAndThenLooksAgain(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s, other := f.open(), f.open()
	must(t, s, "create table t (id int primary key, a text); insert into t values (1, 'a')")
	set := read(t, s, "select * from t")
	must(t, other, "begin; update t set a = 'theirs'")
	time.AfterFunc(500*time.Millisecond, func() { _, _ = other.Run(bg, Request{SQL: "commit"}) })

	refused(t, s, ChangeSet{Changes: []Change{update(set, 0, 1, "mine")}}, 0, apperr.CodeConflict)

	if got := f.cell("select a from t"); got != "theirs" {
		t.Errorf("a = %s", got)
	}
}

func TestALockedRowIsGivenUpOn(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s, other := f.open(), f.open()
	must(t, s, "create table t (id int primary key, a text); insert into t values (1, 'a'), (2, 'b')")
	set := read(t, s, "select * from t order by id")
	must(t, other, "begin; update t set a = 'theirs' where id = 2")

	started := time.Now()
	failed := refused(t, s, ChangeSet{Changes: []Change{update(set, 0, 1, "mine"), update(set, 1, 1, "mine")}}, 1, apperr.CodeBusy)

	if took := time.Since(started); took < 4*time.Second || took > 15*time.Second {
		t.Errorf("gave up after %s", took)
	}
	if failed.Message != msgLocked {
		t.Errorf("message = %q", failed.Message)
	}
	must(t, other, "rollback")
	if got := f.cell("select string_agg(a, ',' order by id) from t"); got != "a,b" {
		t.Errorf("rows = %s", got)
	}
	if got := run(t, s, "show lock_timeout").Statements[0].Set.Rows[0][0]; got != "0" {
		t.Errorf("lock_timeout stayed %v", got)
	}
}

func TestAFailureUndoesTheChangesBeforeIt(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create table t (id int primary key, n int check (n < 100), u int unique deferrable initially deferred);
		insert into t values (1, 1, 1), (2, 2, 2), (3, 3, 3)`)
	set := read(t, s, "select * from t order by id")

	failed := refused(t, s, ChangeSet{Changes: []Change{remove(set, 0), update(set, 1, 1, "500")}}, 1, apperr.CodeInternal)
	if !strings.Contains(failed.Message, "check constraint") {
		t.Errorf("message = %q", failed.Message)
	}
	refused(t, s, ChangeSet{Changes: []Change{remove(set, 0), update(set, 1, 1, "many")}}, 1, apperr.CodeValidation)
	// This one fails at COMMIT.
	refused(t, s, ChangeSet{Changes: []Change{remove(set, 0), update(set, 1, 2, "3")}}, -1, apperr.CodeInternal)

	if got := f.cell("select string_agg(n || '/' || u, ',' order by id) from t"); got != "1/1,2/2,3/3" {
		t.Errorf("rows = %s", got)
	}
}

func TestEachChangeMustChangeExactlyOneRow(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create table t (id int primary key, a text); insert into t values (1, 'a'), (2, 'b');
		create function no() returns trigger language plpgsql as 'begin return null; end';
		create trigger no before update or delete on t for each row when (old.id = 2) execute function no();
		create table r (id int primary key, up int references r on delete cascade); insert into r values (1, null), (2, 1)`)
	set := read(t, s, "select * from t order by id")

	refused(t, s, ChangeSet{Changes: []Change{update(set, 0, 1, "new"), update(set, 1, 1, "new")}}, 1, apperr.CodeConflict)
	refused(t, s, ChangeSet{Changes: []Change{remove(set, 0), remove(set, 1)}}, 1, apperr.CodeConflict)
	if got := f.cell("select string_agg(a, ',' order by id) from t"); got != "a,b" {
		t.Errorf("rows = %s", got)
	}
	must(t, s, "drop trigger no on t; create rule no as on update to t do instead nothing")
	refused(t, s, ChangeSet{Changes: []Change{update(set, 0, 1, "new")}}, 0, apperr.CodeConflict)

	// The first delete takes the second row with it.
	tree := read(t, s, "select * from r order by id")
	refused(t, s, ChangeSet{Changes: []Change{remove(tree, 0), remove(tree, 1)}}, 1, apperr.CodeConflict)
	if got := f.cell("select count(*) from r"); got != "2" {
		t.Errorf("%s rows of r", got)
	}
}

func TestAPartitionedTable(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create table p (region text, id int, a text, primary key (region, id)) partition by list (region);
		create table p_eu partition of p for values in ('eu'); create table p_us partition of p for values in ('us');
		insert into p values ('eu', 1, 'a'), ('us', 1, 'b'), ('us', 2, 'c')`)
	set := read(t, s, "select * from p order by region, id")

	applied(t, s, ChangeSet{Changes: []Change{update(set, 1, 2, "new"), remove(set, 0)}})

	if got := f.cell("select string_agg(region || id || a, ',' order by region, id) from p"); got != "us1new,us2c" {
		t.Errorf("rows = %s", got)
	}
}

func TestATableChangedMeanwhileIsNotWrittenTo(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s, other := f.open(), f.open()
	must(t, s, "create table t (id int primary key, a text, b text); insert into t values (1, 'a', 'b')")
	change := func() ChangeSet {
		return ChangeSet{Changes: []Change{update(read(t, s, "select * from t"), 0, 1, "new")}}
	}

	// Another table took the name.
	c := change()
	must(t, other, "alter table t rename to old; create table t (like old including all); insert into t select * from old")
	refused(t, s, c, 0, apperr.CodeConflict)
	// The table is gone.
	c = change()
	must(t, other, "alter table t rename to gone")
	refused(t, s, c, 0, apperr.CodeConflict)
	// The key went.
	must(t, other, "alter table gone rename to t")
	c = change()
	must(t, other, "alter table t drop constraint t_pkey1")
	refused(t, s, c, 0, apperr.CodeConflict)
	must(t, other, "alter table t add primary key (id)")
	// A column renamed is still the same column.
	c = change()
	must(t, other, "alter table t rename a to x; alter table t rename b to a")
	applied(t, s, c)

	if got := f.cell("select x || a from t"); got != "newb" {
		t.Errorf("row = %s", got)
	}
}

func TestApplyRefusesBeforeItStarts(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, "create table t (id int primary key, a text); insert into t values (1, 'a'), (2, 'b')")
	set := read(t, s, "select * from t order by id")
	twice := read(t, s, "select id, a, a as b, unnest(array[1, 2]) from t")
	view := run(t, s, "select 1 as one").Statements[0].Set

	many := ChangeSet{Changes: make([]Change, maxChanges+1)}
	for name, tc := range map[string]struct {
		set  ChangeSet
		code string
	}{
		"nothing":            {ChangeSet{}, apperr.CodeValidation},
		"too many":           {many, apperr.CodeValidation},
		"no values":          {ChangeSet{Changes: []Change{{ResultID: set.ID, Kind: ChangeUpdate}}}, apperr.CodeValidation},
		"unknown kind":       {ChangeSet{Changes: []Change{{ResultID: set.ID, Kind: "insert"}}}, apperr.CodeValidation},
		"the key":            {ChangeSet{Changes: []Change{update(set, 0, 0, "5")}}, apperr.CodeValidation},
		"no such column":     {ChangeSet{Changes: []Change{update(set, 0, 2, "5")}}, apperr.CodeValidation},
		"no such row":        {ChangeSet{Changes: []Change{update(set, 2, 1, "5")}}, apperr.CodeValidation},
		"negative row":       {ChangeSet{Changes: []Change{remove(set, -1)}}, apperr.CodeValidation},
		"a read-only result": {ChangeSet{Changes: []Change{remove(view, 0)}}, apperr.CodeValidation},
		"no such result":     {ChangeSet{Changes: []Change{{ResultID: "x", Kind: ChangeDelete}}}, apperr.CodeNotFound},
		"a row twice":        {ChangeSet{Changes: []Change{update(set, 0, 1, "x"), remove(set, 0)}}, apperr.CodeValidation},
		"a row shown twice":  {ChangeSet{Changes: []Change{update(twice, 0, 1, "x"), update(twice, 1, 1, "y")}}, apperr.CodeValidation},
		"a row in two sets":  {ChangeSet{Changes: []Change{update(twice, 0, 1, "x"), update(set, 0, 1, "y")}}, apperr.CodeValidation},
		"a column shown twice": {ChangeSet{Changes: []Change{{ResultID: twice.ID, Kind: ChangeUpdate, Set: []CellChange{
			{Column: 1, Value: ptr("x")}, {Column: 2, Value: ptr("y")}}}}}, apperr.CodeValidation},
	} {
		if _, err := s.Preview(tc.set); err == nil || apperr.From(err).Code != tc.code {
			t.Errorf("%s: Preview = %v, want %s", name, err, tc.code)
		}
		if _, err := s.Apply(bg, tc.set, false); err == nil || apperr.From(err).Code != tc.code {
			t.Errorf("%s: Apply = %v, want %s", name, err, tc.code)
		}
	}

	// A result belongs to its tab.
	if _, err := f.open().Apply(bg, ChangeSet{Changes: []Change{remove(set, 0)}}, false); apperr.From(err).Code != apperr.CodeNotFound {
		t.Errorf("another session = %v", err)
	}
	// "Applied" would not be true inside a transaction the user can roll back.
	run(t, s, "begin")
	c := ChangeSet{Changes: []Change{remove(set, 0)}}
	if _, err := s.Apply(bg, c, false); apperr.From(err).Code != apperr.CodeValidation || s.TxStatus() != TxActive {
		t.Errorf("in a transaction = %v, session %s", err, s.TxStatus())
	}
	run(t, s, "rollback")
	applied(t, s, c)
}

func TestProductionAsksBeforeChangesAreApplied(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	must(t, f.open(), "create table t (id int primary key, a text); insert into t values (1, 'a')")
	c := f.saved
	c.Production = true
	if err := f.conns.Update(bg, c, model.Credentials{}); err != nil {
		t.Fatal(err)
	}
	s := f.open()
	set := read(t, s, "select * from t")
	changes := ChangeSet{Changes: []Change{update(set, 0, 1, "new")}}

	_, err := s.Apply(bg, changes, false)
	if e := apperr.From(err); err == nil || e.Code != apperr.CodeConfirmProduction || !strings.Contains(e.Detail, "UPDATE public.t") {
		t.Fatalf("got %v, want the production question", err)
	}
	if got := f.cell("select a from t"); got != "a" {
		t.Fatal("it was written before the yes")
	}
	if res, err := s.Apply(bg, changes, true); err != nil || !res.Applied {
		t.Errorf("confirmed: %+v, %v", res, err)
	}
}

func TestAReadOnlySessionStaysReadOnly(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, "create table t (id int primary key, a text); insert into t values (1, 'a')")
	set := read(t, s, "select * from t")
	run(t, s, "set default_transaction_read_only = on")

	res, err := s.Apply(bg, ChangeSet{Changes: []Change{update(set, 0, 1, "new")}}, false)

	if err != nil || res.Applied || res.Failed == nil {
		t.Fatalf("result = %+v, %v", res, err)
	}
	if got := f.cell("select a from t"); got != "a" {
		t.Errorf("a = %s", got)
	}
}

func TestCancellingAnApplyWritesNothing(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s, other := f.open(), f.open()
	must(t, s, "create table t (id int primary key, a text); insert into t values (1, 'a'), (2, 'b')")
	set := read(t, s, "select * from t order by id")
	must(t, other, "begin; update t set a = 'theirs' where id = 2")
	ctx, cancel := context.WithCancel(bg)
	time.AfterFunc(300*time.Millisecond, cancel)

	res, err := s.Apply(ctx, ChangeSet{Changes: []Change{update(set, 0, 1, "x"), update(set, 1, 1, "x")}}, false)

	if err != nil || res.Applied || res.Failed.Code != apperr.CodeCancelled {
		t.Fatalf("result = %+v, %v", res, err)
	}
	must(t, other, "rollback")
	run(t, s, "select 1")
	if got := f.cell("select string_agg(a, ',' order by id) from t"); got != "a,b" {
		t.Errorf("rows = %s", got)
	}
}

// A trigger ends the connection of its own session, before COMMIT or during it.
func TestAConnectionLostWhileApplying(t *testing.T) {
	for _, tc := range []struct{ name, constraint, message string }{
		{"before the commit", "", msgLostBefore},
		{"during the commit", "constraint", msgUnknown},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t, DefaultBudget)
			s := f.open()
			deferred := ""
			if tc.constraint != "" {
				deferred = "deferrable initially deferred"
			}
			must(t, s, `create table t (id int primary key, a text); insert into t values (1, 'a');
				create function bye() returns trigger language plpgsql as 'begin perform pg_terminate_backend(pg_backend_pid()); return null; end';
				create `+tc.constraint+` trigger bye after update on t `+deferred+` for each row execute function bye()`)
			set := read(t, s, "select * from t")

			_, err := s.Apply(bg, ChangeSet{Changes: []Change{update(set, 0, 1, "new")}}, false)

			if e := apperr.From(err); err == nil || e.Code != apperr.CodeConnRefused || e.Message != tc.message {
				t.Errorf("error = %v, want %q", err, tc.message)
			}
			if _, err := s.Run(bg, Request{SQL: "select 1"}); err == nil {
				t.Error("the session still runs")
			}
			if got := f.cell("select a from t"); got != "a" {
				t.Errorf("a = %s", got)
			}
		})
	}
}

func TestKeysOfEveryKind(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, "create type mood as enum ('sad', 'glad'); create domain code as char(4); set timezone to 'Asia/Tokyo'; set datestyle to 'German'")
	for i, tc := range []struct{ typ, value string }{
		{"text", "O'Hara \\ é"}, {"char(6)", "ab"}, {"code", "ab"}, {"varchar(9)", " x "}, {"uuid", "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"},
		{"timestamptz", "2024-03-09T14:05:06.123456Z"}, {"timestamptz", "infinity"}, {"timestamp", "2024-03-09 14:05:06.5"}, {"date", "2024-03-09"},
		{"real", "0.1"}, {"double precision", "0.1"}, {"numeric", "1.500"}, {"bigint", "9223372036854775807"}, {"boolean", "true"},
		{"mood", "glad"}, {"inet", "10.0.0.1"}, {"cidr", "10.0.0.0/8"}, {"macaddr", "08:00:2b:01:02:03"}, {"time", "10:20:30.5"}, {"name", "x"}, {"oid", "7"},
	} {
		table := fmt.Sprintf("k%d", i)
		run(t, s, fmt.Sprintf("create table %s (k %s primary key, a int); insert into %s values ('%s', 1)", table, tc.typ, table, strings.ReplaceAll(tc.value, "'", "''")))
		set := read(t, s, "select * from "+table)
		res, err := s.Apply(bg, ChangeSet{Changes: []Change{update(set, 0, 1, "2")}}, false)
		if err != nil || !res.Applied {
			t.Errorf("%s %s: %+v, %v", tc.typ, tc.value, res, err)
		}
	}
}

func TestCellTextIsBusyWhileARunGoesOn(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, "create table t (id int primary key, a text); insert into t values (1, 'a')")
	set := read(t, s, "select * from t")
	ctx, cancel := context.WithCancel(bg)
	done := make(chan struct{})
	go func() { defer close(done); _, _ = s.Run(ctx, Request{SQL: "select pg_sleep(30)"}) }()
	time.Sleep(300 * time.Millisecond)

	if _, err := s.CellText(bg, set.ID, 0, 1); apperr.From(err).Code != apperr.CodeBusy {
		t.Errorf("CellText = %v", err)
	}
	if _, err := s.Apply(bg, ChangeSet{Changes: []Change{remove(set, 0)}}, false); apperr.From(err).Code != apperr.CodeBusy {
		t.Errorf("Apply = %v", err)
	}
	cancel()
	<-done
}

func TestCellTextOnALostConnection(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, "create table t (id int primary key, a text); insert into t values (1, 'a')")
	set := read(t, s, "select pg_backend_pid(), id, a from t")
	must(t, f.open(), fmt.Sprintf("select pg_terminate_backend(%v)", set.Rows[0][0]))
	waitFor(t, func() bool {
		_, err := s.CellText(bg, set.ID, 0, 2)
		return err != nil
	})

	if _, err := s.CellText(bg, set.ID, 0, 2); apperr.From(err).Code != apperr.CodeConnRefused {
		t.Errorf("CellText = %v", err)
	}
}
