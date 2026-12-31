package query

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"pureSQL/internal/pgtest"
)

// links writes what a review says of other tables, as "delete public.a 2".
func links(t *testing.T, s *Session, changes ...Change) string {
	t.Helper()
	r, err := s.Review(bg, ChangeSet{Changes: changes})
	if err != nil {
		t.Fatalf("Review: %v", err)
	}
	if got := run(t, s, "select 1").TxStatus; got != TxIdle {
		t.Fatalf("the session is %s after a review", got)
	}
	if r.LinkedUnknown {
		return "unknown"
	}
	var out []string
	for _, l := range r.Linked {
		text := l.Action + " " + l.Table
		if l.Rows != nil {
			text += fmt.Sprintf(" %d", *l.Rows)
		}
		if l.More {
			text += "+"
		}
		out = append(out, text)
	}
	return strings.Join(out, ", ")
}

func TestAReviewNamesTheLinkedTables(t *testing.T) {
	for name, tc := range map[string]struct{ sql, want string }{
		"none": {"create table a (id int)", ""},
		"cascade": {`create table "A b" (t_id bigint references t on delete cascade); insert into "A b" values (1), (1), (2), (null)`,
			`delete public."A b" 2`},
		"none linked now": {"create table a (t_id int references t on delete cascade)", "delete public.a 0"},
		"set null":        {"create table a (t_id int references t on delete set null); insert into a values (1)", "clear public.a 1"},
		"set default":     {"create table a (t_id int default 2 references t on delete set default)", "clear public.a 0"},
		"restrict": {`create table a (t_id int references t on delete restrict); create table b (t_id int references t);
			insert into a values (1)`, ""},
		"many": {"create table a (t_id int references t on delete cascade); insert into a select 1 from generate_series(1, 1001)",
			"delete public.a 1000+"},
		"another key": {"create table a (code text references t (code) on delete cascade); insert into a values ('one'), ('two')",
			"delete public.a 1"},
		// The chain goes on from what is deleted, not from what is cleared.
		"chain": {`create table a (id int primary key, t_id int references t on delete cascade);
			create table b (id int primary key, a_id int references a on delete cascade);
			create table c (id int primary key, b_id int references b on delete set null);
			create table d (c_id int references c on delete cascade); create table e (b_id int references b on delete restrict)`,
			"delete public.a 0, delete public.b, clear public.c"},
		"cycle": {`create table a (id int primary key, t_id int references t on delete cascade);
			alter table t add a_id int references a on delete cascade; insert into a values (1, 1)`,
			"delete public.a, delete public.t"},
		"self-reference": {"alter table t add up int references t on delete cascade; update t set up = 1 where id = 2",
			"delete public.t"},
		"self-reference set null": {"alter table t add up int references t on delete set null", "clear public.t"},
		"two links": {`create table a (x int references t on delete cascade, y int references t on delete cascade);
			insert into a values (1, 1)`, "delete public.a"},
		"delete and clear": {"create table a (x int references t on delete cascade, y int references t on delete set null)",
			"delete public.a 0, clear public.a 0"},
		"partitioned child": {`create table a (n int, t_id int references t on delete cascade) partition by list (n);
			create table a1 partition of a for values in (1); create table a2 partition of a for values in (2);
			insert into a values (1, 1), (2, 1)`, "delete public.a 2"},
		"link of one partition": {`create table a (n int, t_id int) partition by list (n);
			create table a1 partition of a for values in (1); create table a2 partition of a for values in (2);
			alter table a2 add foreign key (t_id) references t on delete cascade; insert into a values (1, 1), (2, 1)`,
			"delete public.a2 1"},
		"inheritance": {`create table a (t_id int references t on delete cascade); create table b () inherits (a);
			insert into b values (1)`, "delete public.a 0"},
	} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(t, DefaultBudget)
			s := f.open()
			must(t, s, "create table t (id int primary key, code text unique); insert into t values (1, 'one'), (2, 'two');"+tc.sql)
			set := read(t, s, "select id, code from t order by id")

			if got := links(t, s, remove(set, 0)); got != tc.want {
				t.Errorf("links = %q, want %q", got, tc.want)
			}
			// An update deletes nothing.
			if got := links(t, s, update(set, 0, 1, "new")); got != "" {
				t.Errorf("links of an update = %q", got)
			}
		})
	}
}

func TestAReviewOfAPartitionedTable(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create table p (region text, id int, primary key (region, id)) partition by list (region);
		create table p_eu partition of p for values in ('eu'); create table p_us partition of p for values in ('us');
		create table a (region text, p_id int, foreign key (region, p_id) references p on delete cascade);
		create table b (region text, p_id int, foreign key (region, p_id) references p_us on delete cascade);
		insert into p values ('eu', 1), ('eu', 2), ('us', 1);
		insert into a values ('eu', 1), ('eu', 2), ('us', 1), ('eu', null)`)

	// The link to one partition may not be about these rows, so it has no count.
	set := read(t, s, "select * from p order by region, id")
	if got := links(t, s, remove(set, 0), remove(set, 1)); got != "delete public.a 2, delete public.b" {
		t.Errorf("from the table: %q", got)
	}
	set = read(t, s, "select * from p_eu order by id")
	if got := links(t, s, remove(set, 0)); got != "delete public.a 1" {
		t.Errorf("from a partition: %q", got)
	}
}

// What the review says is what the delete does.
func TestLinkedRowsGoAsTheReviewSays(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create table t (id int primary key); insert into t values (1);
		create table a (t_id int references t on delete cascade); insert into a values (1);
		create table b (t_id int references t on delete set null); insert into b values (1)`)
	set := read(t, s, "select * from t")
	if got := links(t, s, remove(set, 0)); got != "delete public.a 1, clear public.b 1" {
		t.Errorf("links = %q", got)
	}
	applied(t, s, ChangeSet{Changes: []Change{remove(set, 0)}})
	if got := f.cell("select (select count(*) from a) || ' ' || (select count(*) from b where t_id is null)"); got != "0 1" {
		t.Errorf("rows = %s", got)
	}
}

func TestATableTheRoleCannotReadIsStillNamed(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	role := pgtest.Role(t, f.server)
	owner := f.open()
	must(t, owner, fmt.Sprintf(`create table t (id int primary key); insert into t values (1);
		create schema hidden; create table hidden.a (t_id int references t on delete cascade);
		create table b (t_id int references t on delete cascade); insert into b values (1);
		create table c (t_id int references t on delete cascade); insert into c values (1);
		alter table c enable row level security;
		grant select, update, delete on t to %[1]s; grant select on c to %[1]s`, role.Username))
	t.Cleanup(func() { must(t, f.open(), "drop owned by "+role.Username) })
	s := f.open()
	must(t, s, "set role "+role.Username)
	set := read(t, s, "select * from t")

	// No count where rows are hidden from the role: zero would be a lie.
	if got := links(t, s, remove(set, 0)); got != "delete hidden.a, delete public.b, delete public.c" {
		t.Errorf("links = %q", got)
	}
}

func TestAReviewSaysWhenLinksWereNotRead(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create table t (id int primary key); insert into t values (1);
		create table a (t_id int references t on delete cascade); insert into a values (1)`)
	set := read(t, s, "select * from t")

	// Counting waits for the lock and gives up; the table is named all the same.
	other := f.open()
	must(t, other, "begin; lock table a")
	if got := links(t, s, remove(set, 0)); got != "delete public.a" {
		t.Errorf("with a locked table: %q", got)
	}
	must(t, other, "rollback; begin; lock table pg_catalog.pg_constraint")
	if got := links(t, s, remove(set, 0)); got != "unknown" {
		t.Errorf("with a locked catalog: %q", got)
	}
	must(t, other, "rollback")

	// In the user's transaction nothing is asked, so nothing can break it.
	must(t, s, "begin")
	r, err := s.Review(bg, ChangeSet{Changes: []Change{remove(set, 0)}})
	if err != nil || !r.LinkedUnknown || len(r.Changes) != 1 {
		t.Errorf("in a transaction: %+v, %v", r, err)
	}
	must(t, s, "rollback")

	must(t, other, fmt.Sprintf("select pg_terminate_backend(%s)", fmt.Sprint(run(t, s, "select pg_backend_pid()").Statements[0].Set.Rows[0][0])))
	r, err = s.Review(bg, ChangeSet{Changes: []Change{remove(set, 0)}})
	if err != nil || !r.LinkedUnknown {
		t.Errorf("on a lost connection: %+v, %v", r, err)
	}
}

func TestAReviewKeepsTheSettingsOfTheSession(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, "create table t (id int primary key); insert into t values (1); create table a (t_id int references t on delete cascade); set statement_timeout = '7s'")
	set := read(t, s, "select * from t")
	links(t, s, remove(set, 0))
	if got := run(t, s, "show statement_timeout").Statements[0].Set.Rows[0]; !slices.Equal(got, []any{"7s"}) {
		t.Errorf("statement_timeout = %v", got)
	}
}
