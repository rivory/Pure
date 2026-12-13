package query

import "testing"

func TestChangesSchema(t *testing.T) {
	for sql, want := range map[string]bool{
		"create table a (id int)":                        true,
		"  -- note\n ALTER TABLE a ADD b int":            true,
		"drop view v":                                    true,
		"comment on table a is 'x'":                      true,
		"grant select on a to r":                         true,
		"revoke select on a from r":                      true,
		"import foreign schema s from server f into p":   true,
		"do $$ begin end $$":                             true,
		"call p()":                                       true,
		"select * into b from a":                         true,
		"with x as (select 1) select * into b from x":    true,
		"explain analyze create table b as select 1":     true,
		"explain create table b as select 1":             false,
		"select 'create table a'":                        false,
		"select * from a":                                false,
		"insert into a values (1)":                       false,
		"with x as (select 1) insert into a select 1":    false,
		"update a set created = 1":                       false,
		"truncate a":                                     false,
		"begin":                                          false,
		"commit":                                         false,
		"":                                               false,
		"refresh materialized view m":                    false,
		"security label for x on table a is 'y'":         true,
		"select id from a where note = 'into the woods'": false,
	} {
		if got := changesSchema(sql); got != want {
			t.Errorf("changesSchema(%q) = %v, want %v", sql, got, want)
		}
	}
}

func TestRunSaysWhenTheSchemaChanged(t *testing.T) {
	s := newFixture(t, DefaultBudget).open()

	// Each step runs on the same session, after the one before it.
	for _, step := range []struct {
		sql  string
		want bool
	}{
		{"select 1", false},
		{"create table a (id int)", true},
		{"select * into b from a", true},
		{"create table c as select 1", true},
		{"begin", false},
		{"create table d (id int)", false},
		{"insert into d values (1)", false},
		{"commit", true},
		{"begin; create table e (id int)", false},
		{"rollback", false},
		{"commit", false},
		{"begin; create table f (id int); select 1/0", false},
		{"commit", false},
		{"begin; create table g (id int); commit and chain", true},
		{"rollback", false},
		{"begin; savepoint p; rollback to savepoint p; commit", false},
		// What committed before the failure stays.
		{"create table h (id int); select 1/0", true},
		{"create table h (id int)", false},
	} {
		if got := run(t, s, step.sql).SchemaChanged; got != step.want {
			t.Errorf("Run(%q).SchemaChanged = %v, want %v", step.sql, got, step.want)
		}
	}
}
