package query

import (
	"testing"

	"pureSQL/internal/pgtest"
)

// Another role's functions and operators in public must not run when the user
// edits rows. The keys are of types whose = pg_catalog has for another type only:
// varchar (for text) and an enum (for any enum).
func TestEditingRunsNothingFromPublic(t *testing.T) {
	keys := []struct{ name, column, first, second string }{
		{"varchar", "varchar(8)", "a", "b"},
		{"bpchar", "char(4)", "a", "b"},
		{"name", "name", "a", "b"},
		{"enum", "public.mood", "good", "bad"},
		{"int2", "int2", "1", "2"},
	}
	f := newFixture(t, DefaultBudget)
	s := f.open()
	run(t, s, "create type mood as enum ('good', 'bad')")
	for _, k := range keys {
		run(t, s, `create schema k_`+k.name+`; set search_path to k_`+k.name+`, public;
			create table t (k `+k.column+`, n int, note varchar(20), m mood, primary key (k, n)) partition by list (n);
			create table t1 partition of t for values in (1);
			create table a (k `+k.column+`, n int, foreign key (k, n) references t on delete cascade);
			insert into t values ('`+k.first+`', 1, 'one', 'good'), ('`+k.second+`', 1, 'two', 'good');
			insert into a values ('`+k.first+`', 1), ('`+k.first+`', 1), ('`+k.second+`', 1)`)
	}
	pgtest.Shadow(t, f.server, f.saved.Database, "public.mood")

	for _, k := range keys {
		t.Run(k.name, func(t *testing.T) {
			run(t, s, "set search_path to k_"+k.name+", public")
			before := run(t, s, "show search_path").Statements[0].Set.Rows[0][0]

			set := read(t, s, "select k, n, note, m from t order by note")
			if text, err := s.CellText(bg, set.ID, 0, 2); err != nil || text != "one" {
				t.Errorf("CellText = %q, %v", text, err)
			}
			table := "k_" + k.name + ".a"
			if got := links(t, s, remove(set, 0)); got != "delete "+table+" 2" {
				t.Errorf("linked = %q, want two rows of %s", got, table)
			}
			out := applied(t, s, ChangeSet{Changes: []Change{
				remove(set, 0),
				{ResultID: set.ID, Row: 1, Kind: ChangeUpdate, Set: []CellChange{{Column: 2, Value: ptr("new")}, {Column: 3, Value: ptr("bad")}}},
			}})
			if out.Updated != 1 || out.Deleted != 1 {
				t.Errorf("result = %+v", out)
			}
			left := read(t, s, "select k, n, note, m from t").Rows
			if len(left) != 1 || left[0][2] != "new" || left[0][3] != "bad" {
				t.Errorf("rows = %v", left)
			}
			if got := run(t, s, "show search_path").Statements[0].Set.Rows[0][0]; got != before {
				t.Errorf("search_path = %v, want %v: it is the user's", got, before)
			}
		})
	}
}

// The = of a type of an extension is not in pg_catalog.
func TestAKeyOfAnExtensionType(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	run(t, s, `create schema ext; create extension citext schema ext; set search_path to public, ext;
		create table t (k citext primary key, n int);
		create table a (k citext references t on delete cascade);
		insert into t values ('One', 1), ('two', 2); insert into a values ('ONE')`)

	set := read(t, s, "select k, n from t order by n")
	if got := links(t, s, remove(set, 0)); got != "delete public.a 1" {
		t.Errorf("linked = %q, want the row that differs in case", got)
	}
	applied(t, s, ChangeSet{Changes: []Change{update(set, 1, 1, "3"), remove(set, 0)}})
	if left := read(t, s, "select k, n from t").Rows; len(left) != 1 || left[0][0] != "two" {
		t.Errorf("rows = %v", left)
	}
}
