package tableaction

import (
	"context"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/conn"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"
	"pureSQL/internal/schema"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var bg = context.Background()

// fixture is the service on a fresh database of the test server (see pgtest).
type fixture struct {
	t      *testing.T
	server model.Connection
	conns  *conn.Service
	svc    *Service
	id     string
	db     *pgx.Conn
}

func newFixture(t *testing.T, ddl string, change ...func(*model.Connection)) *fixture {
	t.Helper()
	server := pgtest.Server(t)
	server.Database = pgtest.CreateDatabase(t, server, "action")
	db, err := pgx.Connect(bg, server.GetDSN())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close(bg) })
	if _, err := db.Exec(bg, ddl); err != nil {
		t.Fatal(err)
	}

	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	conns := conn.New(st, secrets.NewMemory())
	conns.Start(bg)
	t.Cleanup(conns.Close)

	c := server
	c.Name, c.Type = "test", model.Postgres
	for _, f := range change {
		f(&c)
	}
	saved, err := conns.Add(bg, c, model.Credentials{Password: c.Password})
	if err != nil {
		t.Fatal(err)
	}
	return &fixture{t: t, server: server, conns: conns, svc: New(conns), id: saved.Uuid.String(), db: db}
}

func uuidOf(t *testing.T, f *fixture) uuid.UUID {
	t.Helper()
	id, err := uuid.Parse(f.id)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func withName(c model.Connection) model.Connection {
	c.Name, c.Type = "other", model.Postgres
	return c
}

// on is an action on a relation as it is now.
func (f *fixture) on(action, schemaName, name string) Spec {
	f.t.Helper()
	s := Spec{ConnectionUUID: f.id, Action: action, Schema: schemaName, Name: name}
	var relkind string
	err := f.db.QueryRow(bg, `SELECT c.oid, c.relkind::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE nspname = $1 AND relname = $2`, schemaName, name).Scan(&s.OID, &relkind)
	if err != nil {
		f.t.Fatalf("%s.%s: %v", schemaName, name, err)
	}
	for kind, k := range kinds {
		if k.relkind == relkind {
			s.Kind = kind
		}
	}
	return s
}

func (f *fixture) exec(sql string) {
	f.t.Helper()
	if _, err := f.db.Exec(bg, sql); err != nil {
		f.t.Fatal(err)
	}
}

// text is the single value of a query.
func (f *fixture) text(sql string) string {
	f.t.Helper()
	var out string
	if err := f.db.QueryRow(bg, "SELECT ("+sql+")::text").Scan(&out); err != nil {
		f.t.Fatal(err)
	}
	return out
}

func (f *fixture) exists(name string) bool {
	return f.text("SELECT to_regclass('"+strings.ReplaceAll(name, "'", "''")+"') IS NOT NULL") == "true"
}

func (f *fixture) done(s Spec) {
	f.t.Helper()
	res, err := f.svc.Run(bg, s)
	if err != nil {
		f.t.Fatalf("%s %s: %v (%s)", s.Action, s.Name, err, apperr.From(err).Detail)
	}
	if !res.Done || len(res.Dependents) != 0 {
		f.t.Fatalf("%s %s: %+v", s.Action, s.Name, res)
	}
}

func (f *fixture) refused(s Spec, code, message string) {
	f.t.Helper()
	_, err := f.svc.Run(bg, s)
	if e := apperr.From(err); e == nil || e.Code != code || !strings.Contains(e.Message, message) {
		f.t.Errorf("%s %s: %+v, want %s %q", s.Action, s.Name, e, code, message)
	}
}

// depends runs an action that others stand in the way of, and returns them.
func (f *fixture) depends(s Spec) []string {
	f.t.Helper()
	res, err := f.svc.Run(bg, s)
	if err != nil {
		f.t.Fatalf("%s %s: %v", s.Action, s.Name, err)
	}
	if res.Done || len(res.Dependents) == 0 || res.Message == "" {
		f.t.Fatalf("%s %s: %+v, want its dependents", s.Action, s.Name, res)
	}
	return res.Dependents
}

func same(t *testing.T, got []string, want ...string) {
	t.Helper()
	if !slices.Equal(got, want) {
		t.Errorf("got  %q\nwant %q", got, want)
	}
}

func TestEachActionOnEachKind(t *testing.T) {
	f := newFixture(t, `
		CREATE SCHEMA app;
		CREATE TABLE app.t (id int); INSERT INTO app.t VALUES (1), (2);
		CREATE TABLE app.p (id int) PARTITION BY LIST (id);
		CREATE TABLE app.p1 PARTITION OF app.p FOR VALUES IN (1);
		CREATE TABLE app.p2 PARTITION OF app.p FOR VALUES IN (2);
		INSERT INTO app.p VALUES (1), (2);
		CREATE VIEW app.v AS SELECT 1 AS n;
		CREATE MATERIALIZED VIEW app.m AS SELECT count(*) AS n FROM app.p;
		CREATE FOREIGN DATA WRAPPER w; CREATE SERVER s FOREIGN DATA WRAPPER w;
		CREATE FOREIGN TABLE app.f (id int) SERVER s`)

	f.exec("INSERT INTO app.p VALUES (1)")
	f.done(f.on(Refresh, "app", "m"))
	if got := f.text("SELECT n FROM app.m"); got != "3" {
		t.Errorf("the materialized view has %s rows counted, want 3", got)
	}
	f.done(f.on(Empty, "app", "p1")) // one partition
	if got := f.text("SELECT count(*) FROM app.p"); got != "1" {
		t.Errorf("%s rows are left in the other partition, want 1", got)
	}
	f.done(f.on(Empty, "app", "p"))
	f.done(f.on(Empty, "app", "t"))
	if got := f.text("SELECT count(*) FROM (SELECT FROM app.p UNION ALL SELECT FROM app.t) r"); got != "0" {
		t.Errorf("%s rows are left", got)
	}

	for _, name := range []string{"t", "p", "p1", "v", "m", "f"} {
		s := f.on(Rename, "app", name)
		s.NewName = name + "_new"
		f.done(s)
		if f.on(Drop, "app", name+"_new").OID != s.OID {
			t.Errorf("%s: another relation has the new name", name)
		}
	}
	for _, name := range []string{"p1_new", "t_new", "m_new", "p_new", "v_new", "f_new"} {
		f.done(f.on(Drop, "app", name))
	}
	if got := f.text("SELECT count(*) FROM pg_class WHERE relnamespace = 'app'::regnamespace"); got != "0" {
		t.Errorf("%s relations are left", got)
	}
	if n := len(f.conns.SessionPIDs(uuidOf(t, f))); n != 0 {
		t.Errorf("%d sessions left open", n)
	}
}

func TestHostileNames(t *testing.T) {
	const schemaName, name, newName = `a"b; DROP TABLE public.keep; --`, `Ta'ble "x".y`, `$$ select "1"; é`
	f := newFixture(t, `CREATE TABLE keep (id int); CREATE SCHEMA `+pgx.Identifier{schemaName}.Sanitize())
	f.exec("CREATE TABLE " + pgx.Identifier{schemaName, name}.Sanitize() + " (id int)")

	s := f.on(Rename, schemaName, name)
	s.NewName = newName
	f.done(s)
	f.done(f.on(Empty, schemaName, newName))
	f.done(f.on(Drop, schemaName, newName))
	if !f.exists("public.keep") {
		t.Error("the other table is gone")
	}
}

func TestDropAsksAboutWhatDepends(t *testing.T) {
	f := newFixture(t, `
		CREATE SCHEMA app;
		CREATE TABLE app.users (id int PRIMARY KEY);
		CREATE TABLE orders (id int, user_id int CONSTRAINT orders_user REFERENCES app.users);
		CREATE VIEW app.names AS SELECT id FROM app.users;
		CREATE VIEW top AS SELECT id FROM app.names`)
	s := f.on(Drop, "app", "users")

	found := f.depends(s)
	// The order is PostgreSQL's.
	sorted := slices.Sorted(slices.Values(found))
	same(t, sorted,
		"constraint orders_user on table public.orders depends on table app.users",
		"view app.names depends on table app.users",
		"view public.top depends on view app.names")
	if !f.exists("app.users") || !f.exists("public.top") {
		t.Fatal("something is gone already")
	}

	// One more since the user was asked: they are asked again.
	f.exec("CREATE VIEW app.more AS SELECT id FROM app.users")
	s.Dependents = found
	again := f.depends(s)
	if len(again) != 4 || !f.exists("app.names") {
		t.Fatalf("dependents = %q", again)
	}
	s.Dependents = again
	f.done(s)
	for _, gone := range []string{"app.users", "app.names", "public.top", "app.more"} {
		if f.exists(gone) {
			t.Errorf("%s is still there", gone)
		}
	}
	if !f.exists("public.orders") {
		t.Error("the table with the foreign key went too: only its key should")
	}
}

// What the user agreed to lose is no longer in the way: no CASCADE is needed.
func TestDropWithoutCascadeWhenNothingDependsAnyMore(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int); CREATE VIEW v AS SELECT id FROM t`)
	s := f.on(Drop, "public", "t")
	s.Dependents = f.depends(s)
	f.exec("DROP VIEW v")
	res, err := f.svc.Run(bg, s)
	if err != nil || !res.Done || res.SQL != `DROP TABLE "public"."t";` {
		t.Errorf("%+v, %v", res, err)
	}
}

// The list of what a TRUNCATE empties must be the one PostgreSQL acts on, which
// it tells in its notices once it is done.
func TestEmptyAsksAboutForeignKeys(t *testing.T) {
	const ddl = `
		CREATE SCHEMA app;
		CREATE TABLE users (id int PRIMARY KEY, boss int REFERENCES users);
		CREATE TABLE app.orders (id int PRIMARY KEY, user_id int REFERENCES users);
		CREATE TABLE app.items (order_id int REFERENCES app.orders);
		CREATE TABLE visits (day int, user_id int REFERENCES users) PARTITION BY LIST (day);
		CREATE TABLE visits_1 PARTITION OF visits FOR VALUES IN (1);
		CREATE TABLE visits_2 PARTITION OF visits FOR VALUES IN (2);
		CREATE TABLE alone (id int);
		CREATE TABLE parted (id int PRIMARY KEY) PARTITION BY LIST (id);
		CREATE TABLE parted_1 PARTITION OF parted FOR VALUES IN (1);
		CREATE TABLE parted_2 PARTITION OF parted FOR VALUES IN (2);
		CREATE TABLE to_parted (id int REFERENCES parted);
		INSERT INTO users VALUES (1, 1); INSERT INTO app.orders VALUES (1, 1); INSERT INTO app.items VALUES (1);
		INSERT INTO visits VALUES (1, 1); INSERT INTO alone VALUES (1);
		INSERT INTO parted VALUES (1), (2); INSERT INTO to_parted VALUES (1), (2)`
	for name, want := range map[string][]string{
		"users":    {"table app.items", "table app.orders", "table public.visits", "table public.visits_1", "table public.visits_2"},
		"parted":   {"table public.to_parted"},
		"parted_1": {"table public.to_parted"},
	} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(t, ddl)
			s := f.on(Empty, "public", name)
			found := f.depends(s)
			same(t, found, want...)
			if f.text("SELECT count(*) FROM "+name) == "0" {
				t.Fatal("it was emptied already")
			}

			s.Dependents = found
			same(t, f.noticed(s), want...)

			s.Dependents = found[:len(found)-1]
			if len(s.Dependents) > 0 {
				same(t, f.depends(s), want...)
			}
			s.Dependents = found
			f.done(s)
			if got := f.text("SELECT count(*) FROM " + strings.TrimPrefix(want[0], "table ")); got != "0" {
				t.Errorf("%s rows are left in %s", got, want[0])
			}
			if f.text("SELECT count(*) FROM alone") != "1" {
				t.Error("a table with no key was emptied")
			}
		})
	}
}

// noticed runs the statement, rolls it back, and returns the tables PostgreSQL
// says it went on to, with their schemas.
func (f *fixture) noticed(s Spec) []string {
	f.t.Helper()
	config, err := pgx.ParseConfig(f.server.GetDSN())
	if err != nil {
		f.t.Fatal(err)
	}
	var out []string
	config.OnNotice = func(_ *pgconn.PgConn, n *pgconn.Notice) {
		if _, name, ok := strings.Cut(n.Message, `truncate cascades to table "`); ok {
			out = append(out, strings.TrimSuffix(name, `"`))
		}
	}
	db, err := pgx.ConnectConfig(bg, config)
	if err != nil {
		f.t.Fatal(err)
	}
	defer db.Close(bg)
	sql, err := s.SQL()
	if err != nil {
		f.t.Fatal(err)
	}
	if _, err := db.Exec(bg, "BEGIN; "+sql+" ROLLBACK"); err != nil {
		f.t.Fatal(err)
	}
	for i, name := range out {
		out[i] = "table " + f.text("SELECT relnamespace::regnamespace || '.' || relname FROM pg_class WHERE relname = '"+name+"'")
	}
	return slices.Sorted(slices.Values(out))
}

// A table that others inherit from is emptied alone.
func TestEmptyLeavesTheTablesThatInherit(t *testing.T) {
	f := newFixture(t, `CREATE TABLE base (id int); CREATE TABLE child () INHERITS (base);
		INSERT INTO base VALUES (1); INSERT INTO child VALUES (2)`)
	f.done(f.on(Empty, "public", "base"))
	if got := f.text("SELECT string_agg(id::text, ',') FROM base"); got != "2" {
		t.Errorf("rows = %s, want the one of the child", got)
	}
}

func TestAnotherObjectIsNotTouched(t *testing.T) {
	f := newFixture(t, `CREATE TABLE again (id int); CREATE TABLE changed (id int); CREATE TABLE moved (id int); CREATE SCHEMA app`)
	again, changed, moved := f.on(Drop, "public", "again"), f.on(Drop, "public", "changed"), f.on(Drop, "public", "moved")
	f.exec(`DROP TABLE again; CREATE TABLE again (id int);
		DROP TABLE changed; CREATE VIEW changed AS SELECT 1;
		ALTER TABLE moved SET SCHEMA app; CREATE TABLE moved (id int)`)
	// The same number for another kind.
	kind := f.on(Drop, "public", "again")
	kind.Kind = schema.KindPartitioned
	for _, s := range []Spec{again, changed, moved, kind} {
		for _, action := range []string{Drop, Empty, Rename} {
			s.Action, s.NewName = action, "other"
			f.refused(s, apperr.CodeConflict, "created again")
		}
	}
	for _, name := range []string{"public.again", "public.changed", "public.moved", "app.moved"} {
		if !f.exists(name) {
			t.Errorf("%s is gone", name)
		}
	}
}

// The table is replaced while the action waits for it, after it was checked.
func TestATableReplacedWhileWaiting(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int)`)
	s := f.on(Drop, "public", "t")
	f.exec("BEGIN; ALTER TABLE t RENAME TO old; CREATE TABLE t (id int)")

	failed := make(chan error, 1)
	go func() {
		_, err := f.svc.Run(bg, s)
		failed <- err
	}()
	f.waiting()
	f.exec("COMMIT")
	if e := apperr.From(<-failed); e == nil || e.Code != apperr.CodeConflict {
		t.Errorf("error = %+v, want a conflict", e)
	}
	if !f.exists("public.t") || !f.exists("public.old") {
		t.Error("a table is gone")
	}
}

// waiting returns when a session of the database waits for a lock.
func (f *fixture) waiting() {
	f.t.Helper()
	for range 200 {
		if f.text("SELECT count(*) FROM pg_locks l JOIN pg_database d ON d.oid = l.database WHERE d.datname = current_database() AND NOT l.granted") != "0" {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	f.t.Fatal("nothing waits for a lock")
}

func TestALockedTable(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int PRIMARY KEY); CREATE TABLE child (id int REFERENCES t)`)
	s := f.on(Empty, "public", "child")

	f.exec("BEGIN; SELECT * FROM child")
	started := time.Now()
	f.refused(s, apperr.CodeBusy, "Another session")
	if took := time.Since(started); took < 4*time.Second || took > 10*time.Second {
		t.Errorf("it took %s, want 5 seconds", took)
	}
	f.exec("COMMIT")

	tab, err := f.conns.OpenSession(bg, f.id, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tab.Close(bg)
	if _, err := tab.Conn.Exec(bg, "BEGIN; SELECT * FROM child"); err != nil {
		t.Fatal(err)
	}
	f.refused(s, apperr.CodeBusy, "One of your tabs")
	// A DROP waits for the tables its foreign keys are on.
	parent := f.on(Drop, "public", "t")
	parent.Dependents = []string{"constraint child_id_fkey on table public.child depends on table public.t"}
	f.refused(parent, apperr.CodeBusy, "One of your tabs")
	if _, err := tab.Conn.Exec(bg, "ROLLBACK"); err != nil {
		t.Fatal(err)
	}
	f.done(s)
	f.done(parent)
}

func TestCancelWhileItWaits(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int)`)
	s := f.on(Drop, "public", "t")
	f.exec("BEGIN; SELECT * FROM t")
	ctx, cancel := context.WithCancel(bg)
	failed := make(chan error, 1)
	go func() {
		_, err := f.svc.Run(ctx, s)
		failed <- err
	}()
	f.waiting()
	started := time.Now()
	cancel()
	if e := apperr.From(<-failed); e == nil || e.Code != apperr.CodeCancelled {
		t.Errorf("error = %+v", e)
	}
	if took := time.Since(started); took > 2*time.Second {
		t.Errorf("it took %s to stop", took)
	}
	f.exec("COMMIT")
	if !f.exists("public.t") {
		t.Error("the table is gone")
	}
}

// A trigger ends the connection of its own session, before COMMIT or during it.
func TestALostConnection(t *testing.T) {
	const bye = `CREATE FUNCTION bye() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_terminate_backend(pg_backend_pid()); RETURN NULL; END';
		CREATE TABLE t (id int); INSERT INTO t VALUES (1);`
	for message, ddl := range map[string]string{
		"The connection was lost. Nothing was changed.": `CREATE TRIGGER bye AFTER TRUNCATE ON t EXECUTE FUNCTION bye()`,
		msgUnknown: `CREATE TABLE log (id int);
			CREATE CONSTRAINT TRIGGER bye AFTER INSERT ON log DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bye();
			CREATE FUNCTION note() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN INSERT INTO log VALUES (1); RETURN NULL; END';
			CREATE TRIGGER note AFTER TRUNCATE ON t EXECUTE FUNCTION note()`,
	} {
		f := newFixture(t, bye+ddl)
		f.refused(f.on(Empty, "public", "t"), apperr.CodeConnRefused, message)
		if got := f.text("SELECT count(*) FROM t"); got != "1" {
			t.Errorf("%s rows are left", got)
		}
	}
}

func TestReadOnly(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int)`, func(c *model.Connection) { c.ReadOnly = true })
	for _, action := range []string{Drop, Empty, Rename} {
		s := f.on(action, "public", "t")
		s.NewName, s.Confirmed = "u", true
		f.refused(s, apperr.CodeValidation, "read only")
	}
	if !f.exists("public.t") {
		t.Error("the table is gone")
	}
}

// The role is made read only on the server, which the application does not know.
func TestReadOnlyOnTheServer(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int)`)
	f.exec("ALTER DATABASE " + f.server.Database + " SET default_transaction_read_only = on")
	f.refused(f.on(Drop, "public", "t"), apperr.CodeInternal, "read-only transaction")
}

func TestProductionAsksFirst(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int); CREATE MATERIALIZED VIEW m AS SELECT 1`, func(c *model.Connection) { c.Production = true })
	for _, s := range []Spec{f.on(Drop, "public", "t"), f.on(Empty, "public", "t"), f.on(Rename, "public", "t"), f.on(Refresh, "public", "m")} {
		s.NewName = "u"
		res, err := f.svc.Run(bg, s)
		sql, _ := s.SQL()
		if e := apperr.From(err); res != nil || e == nil || e.Code != apperr.CodeConfirmProduction || e.Detail != sql {
			t.Errorf("%s: %+v, %+v", s.Action, res, e)
		}
	}
	s := f.on(Drop, "public", "t")
	s.Confirmed = true
	f.done(s)
}

func TestErrorsOfTheServer(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int); CREATE TABLE taken (id int); CREATE EXTENSION pg_stat_statements`)
	s := f.on(Rename, "public", "t")
	s.NewName = "taken"
	f.refused(s, apperr.CodeInternal, `relation "taken" already exists. Nothing was changed.`)

	// CASCADE would not help, so it is not offered.
	_, err := f.svc.Run(bg, f.on(Drop, "public", "pg_stat_statements"))
	if e := apperr.From(err); e == nil || !strings.Contains(e.Message, "requires it") || !strings.Contains(e.Detail, "extension") {
		t.Errorf("error = %+v", e)
	}

	role := pgtest.Role(t, f.server)
	other, err := f.conns.Add(bg, withName(role), model.Credentials{Password: role.Password})
	if err != nil {
		t.Fatal(err)
	}
	s = f.on(Drop, "public", "t")
	s.ConnectionUUID = other.Uuid.String()
	f.refused(s, apperr.CodePermissionDenied, "must be owner of table t")
}

// Another role's functions and operators in public must not run as the user.
func TestRunsNothingFromPublic(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int PRIMARY KEY); CREATE TABLE child (id int REFERENCES t); CREATE VIEW v AS SELECT id FROM t`)
	f.exec("ALTER DATABASE " + f.server.Database + " SET search_path = public, pg_catalog")
	empty, drop := f.on(Empty, "public", "t"), f.on(Drop, "public", "t")
	pgtest.Shadow(t, f.server, f.server.Database)

	empty.Dependents = f.depends(empty)
	same(t, empty.Dependents, "table public.child")
	f.done(empty)

	tab, err := f.conns.OpenSession(bg, f.id, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tab.Close(bg)
	if _, err := tab.Conn.Exec(bg, "BEGIN; LOCK TABLE public.t"); err != nil {
		t.Fatal(err)
	}
	f.refused(drop, apperr.CodeBusy, "One of your tabs")
	if _, err := tab.Conn.Exec(bg, "ROLLBACK"); err != nil {
		t.Fatal(err)
	}
	drop.Dependents = f.depends(drop)
	f.done(drop)
}
