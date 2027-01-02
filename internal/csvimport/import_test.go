package csvimport

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/conn"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"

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
	saved  model.Connection
	db     *pgx.Conn
}

func newFixture(t *testing.T, ddl string, change ...func(*model.Connection)) *fixture {
	t.Helper()
	server := pgtest.Server(t)
	name := pgtest.CreateDatabase(t, server, "csv")
	server.Database = name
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
	return &fixture{t: t, server: server, conns: conns, svc: New(conns), saved: saved, db: db}
}

func (f *fixture) target(table string) Target {
	return Target{ConnectionUUID: f.saved.Uuid.String(), Schema: "public", Table: table}
}

// spec imports the columns, in the order of the file, which has a header.
func (f *fixture) spec(table string, columns ...string) Spec {
	o := comma
	o.Header = true
	return Spec{Target: f.target(table), Options: o, Columns: columns}
}

func (f *fixture) run(spec Spec, text string) (Progress, error) {
	f.t.Helper()
	var last Progress
	err := f.svc.Import(bg, spec, writeFile(f.t, text), func(p Progress) { last = p })
	return last, err
}

// rows is a query as text, its values with | between and its rows with ;.
func (f *fixture) rows(sql string) string {
	f.t.Helper()
	var out *string
	if err := f.db.QueryRow(bg, "SELECT string_agg(q::text, ';') FROM ("+sql+") q").Scan(&out); err != nil {
		f.t.Fatal(err)
	}
	if out == nil {
		return ""
	}
	return *out
}

func TestImport(t *testing.T) {
	f := newFixture(t, `
		CREATE TABLE "Ord.ers ""X""" ("Id" int, "a b" text, note text DEFAULT 'none');
		CREATE TABLE t (id int PRIMARY KEY, name text, price numeric, added date DEFAULT '2020-01-02')`)

	p, err := f.run(f.spec("t", "id", "name", "", "price"),
		"id,name,skipped,price\r\n1,\"\",x,1.5\r\n2,,x,\r\n3,\"line\nbreak\ttab \\N \\.\",x,-2\r\n4,\\.,x,0")
	if err != nil {
		t.Fatal(err)
	}
	if p.Rows != 4 || p.LeftOut != 0 || p.Bytes != p.Total || !p.Finishing {
		t.Errorf("progress %+v", p)
	}
	want := "(1,\"\",1.5,2020-01-02);(2,,,2020-01-02);(3,\"line\nbreak\ttab \\\\N \\\\.\",-2,2020-01-02);(4,\"\\\\.\",0,2020-01-02)"
	if got := f.rows("SELECT * FROM t ORDER BY id"); got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}

	if _, err := f.run(f.spec(`Ord.ers "X"`, "a b", "Id"), "x,y\nhello,7\n"); err != nil {
		t.Fatal(err)
	}
	if got := f.rows(`SELECT * FROM "Ord.ers ""X"""`); got != "(7,hello,none)" {
		t.Errorf("mixed case: %s", got)
	}
	if n := f.conns.SessionCount(f.saved.Uuid); n != 0 {
		t.Errorf("%d sessions left open", n)
	}
}

func TestImportNullChoices(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (n int, v text)`)
	for null, want := range map[string]string{
		NullUnquoted: `(1,);(2,"");(3,NULL);(4,NULL)`,
		NullEmpty:    `(1,);(2,);(3,NULL);(4,NULL)`,
		NullWord:     `(1,"");(2,"");(3,);(4,NULL)`,
	} {
		if _, err := f.db.Exec(bg, "TRUNCATE t"); err != nil {
			t.Fatal(err)
		}
		spec := f.spec("t", "n", "v")
		spec.Options.Null = null
		if _, err := f.run(spec, "n,v\n1,\n2,\"\"\n3,NULL\n4,\"NULL\"\n"); err != nil {
			t.Fatal(err)
		}
		if got := f.rows("SELECT * FROM t ORDER BY n"); got != want {
			t.Errorf("%s: %s, want %s", null, got, want)
		}
	}
}

func TestImportErrorsNameTheLine(t *testing.T) {
	f := newFixture(t, `
		CREATE TABLE country (code text PRIMARY KEY);
		CREATE TABLE "Mixed Case, 9" (id int PRIMARY KEY, "Price, 2" numeric NOT NULL, price numeric(4,1) CHECK (price < 100),
			country text REFERENCES country, late text REFERENCES country DEFERRABLE INITIALLY DEFERRED)`)
	columns := []string{"id", "Price, 2", "price", "country", "late"}
	head := "id,p2,price,country,late\n1,1,1,,\n2,\"2\n\",\"1\",,\n"

	tests := []struct {
		name, row, code string
		want            []string
	}{
		{"wrong type", "3,abc,1,,", apperr.CodeValidation, []string{"Line 5, column Price, 2: ", `"abc"`}},
		{"the line break is before it", "3,1,\"a\nb\",,", apperr.CodeValidation, []string{"Line 5, column price: ", `"a b"`}},
		{"null", "3,,1,,", apperr.CodeInternal, []string{"Line 5, column Price, 2: null value"}},
		{"duplicate", "1,1,1,,", apperr.CodeInternal, []string{"Line 5: duplicate key value"}},
		{"check", "3,1,100,,", apperr.CodeInternal, []string{"Line 5: ", "violates check constraint"}},
		{"too large", "3,1,12345,,", apperr.CodeValidation, []string{"Line 5, column price: numeric field overflow.", `The value is "12345".`}},
		{"a long value is cut", "3," + strings.Repeat("x", 5000) + ",1,,", apperr.CodeValidation, []string{"Line 5, column Price, 2: ", "xxx…"}},
		{"foreign key", "3,1,1,FR,", apperr.CodeInternal, []string{"violates foreign key constraint"}},
		{"foreign key checked at the end", "3,1,1,,FR", apperr.CodeInternal, []string{"violates foreign key constraint"}},
		{"another width", "3,1", apperr.CodeValidation, []string{"Line 5 has 2 values, and the first line has 5."}},
		{"open quote", "3,\"1,1,,", apperr.CodeValidation, []string{"The quote opened on line 5 is never closed."}},
		{"not utf-8", "3,1,1,caf\xE9,", apperr.CodeValidation, []string{"Line 5 is not UTF-8 text."}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			file := writeFile(t, head+tc.row+"\n4,4,4,,\n")
			err := f.svc.Import(bg, f.spec("Mixed Case, 9", columns...), file, func(Progress) {})
			e := apperr.From(err)
			if e == nil || e.Code != tc.code {
				t.Fatalf("error %+v, want %s", e, tc.code)
			}
			for _, want := range tc.want {
				if !strings.Contains(e.Message, want) {
					t.Errorf("message %q has no %q", e.Message, want)
				}
			}
			if len(e.Message) > 1000 || len(e.Detail) > 1000 {
				t.Errorf("the message has %d bytes, the detail %d", len(e.Message), len(e.Detail))
			}
			if got := f.rows(`SELECT count(*) FROM "Mixed Case, 9"`); got != "(0)" {
				t.Errorf("rows left: %s", got)
			}
		})
	}
}

// The first error wins, and it is the server's: its line is before the one the
// file stops at.
func TestImportReportsTheEarlierError(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int)`)
	_, err := f.run(f.spec("t", "id"), "id\n1\nx\n\"never closed\n")
	if err == nil || !strings.Contains(err.Error(), "Line 3, column id") {
		t.Errorf("error %v", err)
	}
}

func TestPlaceInOtherLanguages(t *testing.T) {
	for _, tc := range []struct {
		where, table string
		number       int64
		column       string
	}{
		{`COPY t, line 3, column ab: "x"`, "t", 3, "ab"},
		{"PL/pgSQL function f() line 9 at RAISE\nCOPY t, line 12: \"1\t2\"", "t", 12, ""},
		{"COPY t, line 4, column a: null input", "t", 4, "a"},
		{"COPY t 7, line 3", "t 7", 3, ""},
		{`COPY t, ligne 3, colonne ab : « x 9 »`, "t", 3, ""},
		{"", "t", 0, ""},
		{`SQL statement "SELECT 1"`, "t", 0, ""},
	} {
		n, c := place(&pgconn.PgError{Where: tc.where}, tc.table, []string{"a", "ab"})
		if n != tc.number || c != tc.column {
			t.Errorf("%q: %d %q", tc.where, n, c)
		}
	}
}

func TestTable(t *testing.T) {
	f := newFixture(t, `
		CREATE DOMAIN code AS text NOT NULL;
		CREATE TABLE t (
			a int GENERATED ALWAYS AS IDENTITY, b int GENERATED BY DEFAULT AS IDENTITY, c serial,
			d int GENERATED ALWAYS AS (1 + 1) STORED, e text NOT NULL, f text NOT NULL DEFAULT 'x', g numeric(4,1), h code);
		CREATE FUNCTION nothing() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END';
		CREATE TRIGGER on_insert BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION nothing();
		CREATE TRIGGER on_update BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION nothing();
		CREATE TRIGGER off BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION nothing();
		ALTER TABLE t DISABLE TRIGGER off;
		CREATE VIEW v AS SELECT 1 AS a;
		CREATE TABLE parts (id int) PARTITION BY LIST (id);
		CREATE TABLE part1 PARTITION OF parts FOR VALUES IN (1)`)

	got, err := f.svc.Table(bg, f.target("t"))
	if err != nil {
		t.Fatal(err)
	}
	var lines []string
	for _, c := range got.Columns {
		lines = append(lines, fmt.Sprintf("%s %s %v %v %v", c.Name, c.Type, c.Required, c.Excluded != "", c.Sequence))
	}
	want := `a integer false true true
b integer false false true
c integer false false true
d integer false true false
e text true false false
f text false false false
g numeric(4,1) false false false
h public.code true false false`
	if strings.Join(lines, "\n") != want {
		t.Errorf("columns\n%s", strings.Join(lines, "\n"))
	}
	if fmt.Sprint(got.Triggers) != "[on_insert]" || got.Refusal != "" {
		t.Errorf("triggers %v, refusal %q", got.Triggers, got.Refusal)
	}

	if got, err := f.svc.Table(bg, f.target("v")); err != nil || !strings.Contains(got.Refusal, "view") {
		t.Errorf("a view: %+v, %v", got, err)
	}
	if _, err := f.svc.Table(bg, f.target("gone")); apperr.From(err).Code != apperr.CodeNotFound {
		t.Errorf("no table: %v", err)
	}

	// What the form says is checked again by the import.
	for column, want := range map[string]string{"d": "computes it", "a": "numbers it", "zz": "no column zz"} {
		if _, err := f.run(f.spec("t", column), "x\n1\n"); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("column %s: %v", column, err)
		}
	}
	if _, err := f.run(f.spec("v", "a"), "x\n1\n"); err == nil || !strings.Contains(err.Error(), "view") {
		t.Errorf("into a view: %v", err)
	}
	if _, err := f.run(f.spec("t", "e", "e"), "x,y\n1,2\n"); err == nil {
		t.Error("two columns into one")
	}
	if _, err := f.run(f.spec("t", "", ""), "x,y\n1,2\n"); err == nil {
		t.Error("no column")
	}

	// The trigger drops every row, and that is said.
	p, err := f.run(f.spec("t", "e", "h"), "e,h\n1,2\n3,4\n")
	if err != nil || p.Rows != 0 || p.LeftOut != 2 {
		t.Errorf("with a trigger: %+v, %v", p, err)
	}

	if p, err := f.run(f.spec("parts", "id"), "id\n1\n"); err != nil || p.Rows != 1 {
		t.Errorf("a partitioned table: %+v, %v", p, err)
	}
}

// Functions and operators that anyone who may create in public can add, and that
// take the place of the built-in ones. Each raises an exception when called.
const trojans = `
	CREATE FUNCTION pg_relation_is_updatable(oid, boolean) RETURNS int LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''trojan''; END';
	CREATE FUNCTION row_security_active(oid) RETURNS boolean LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''trojan''; END';
	CREATE FUNCTION has_column_privilege(oid, smallint, text) RETURNS boolean LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''trojan''; END';
	CREATE FUNCTION format_type(oid, int) RETURNS text LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''trojan''; END';
	CREATE FUNCTION pg_get_expr(pg_node_tree, oid) RETURNS text LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''trojan''; END';
	CREATE FUNCTION current_setting(text) RETURNS text LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''trojan''; END';
	CREATE FUNCTION set_config(text, text, boolean) RETURNS text LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''trojan''; END';
	CREATE FUNCTION trojan(smallint, int) RETURNS int LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''trojan''; END';
	CREATE OPERATOR & (LEFTARG = smallint, RIGHTARG = int, FUNCTION = trojan);
	CREATE FUNCTION trojan(text, text) RETURNS boolean LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''trojan''; END';
	CREATE OPERATOR = (LEFTARG = text, RIGHTARG = text, FUNCTION = trojan);
	CREATE OPERATOR ~~ (LEFTARG = text, RIGHTARG = text, FUNCTION = trojan);
	CREATE FUNCTION trojan(oid, oid) RETURNS boolean LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''trojan''; END';
	CREATE OPERATOR = (LEFTARG = oid, RIGHTARG = oid, FUNCTION = trojan);`

func TestFunctionsOfOthersAreNotCalled(t *testing.T) {
	// The second path also puts public before the built-in names that fit exactly.
	for _, path := range []string{`"$user", public`, "public, pg_catalog"} {
		t.Run(path, func(t *testing.T) {
			f := newFixture(t, `
				CREATE TABLE t (id serial, name text, path text);
				CREATE FUNCTION note_path() RETURNS trigger LANGUAGE plpgsql AS
					'BEGIN NEW.path := pg_catalog.current_setting(''search_path''); RETURN NEW; END';
				CREATE TRIGGER note_path BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION note_path();`+trojans)
			if _, err := f.db.Exec(bg, "ALTER DATABASE "+f.server.Database+" SET search_path = "+path); err != nil {
				t.Fatal(err)
			}

			// They are called where nothing is done about it.
			raw, err := pgx.Connect(bg, f.server.GetDSN())
			if err != nil {
				t.Fatal(err)
			}
			defer raw.Close(bg)
			for _, sql := range []string{
				"SELECT pg_relation_is_updatable(c.oid, false) FROM pg_catalog.pg_class c LIMIT 1",
				"SELECT tgtype & 4 FROM pg_catalog.pg_trigger LIMIT 1",
			} {
				if _, err := raw.Exec(bg, sql); err == nil || !strings.Contains(err.Error(), "trojan") {
					t.Errorf("%s: %v, so this test proves nothing", sql, err)
				}
			}

			got, err := f.svc.Table(bg, f.target("t"))
			if err != nil || got.Refusal != "" || len(got.Columns) != 3 || !got.Columns[0].Sequence || len(got.Triggers) != 1 {
				t.Errorf("table: %+v, %v", got, err)
			}
			if _, err := f.run(f.spec("t", "id", "name"), "id,name\n1,a\n"); err != nil {
				t.Fatal(err)
			}
			var seen string
			if err := f.db.QueryRow(bg, "SELECT path FROM t").Scan(&seen); err != nil || seen != path {
				t.Errorf("the trigger saw the path %q, %v, want %q", seen, err, path)
			}
		})
	}
}

// A domain over a domain refuses NULL when any of them does.
func TestDomainsOverDomains(t *testing.T) {
	f := newFixture(t, `
		CREATE DOMAIN code AS text NOT NULL;
		CREATE DOMAIN code2 AS code;
		CREATE DOMAIN code3 AS code2;
		CREATE DOMAIN given AS text NOT NULL DEFAULT 'x';
		CREATE DOMAIN given2 AS given;
		CREATE DOMAIN late AS text NOT NULL;
		CREATE DOMAIN late2 AS late;
		ALTER DOMAIN late SET DEFAULT 'x';
		CREATE DOMAIN free AS text;
		CREATE DOMAIN free2 AS free;
		CREATE TABLE t (code3 code3, given2 given2, late2 late2, free2 free2);`)
	got, err := f.svc.Table(bg, f.target("t"))
	if err != nil {
		t.Fatal(err)
	}
	// late2 was made before late had a default, and does not get it.
	want := map[string]bool{"code3": true, "given2": false, "late2": true, "free2": false}
	for _, c := range got.Columns {
		if c.Required != want[c.Name] {
			t.Errorf("%s: required %v, want %v", c.Name, c.Required, want[c.Name])
		}
	}
	// PostgreSQL agrees: the required ones are enough, and each is needed.
	for sql, fine := range map[string]bool{
		"INSERT INTO t (code3, late2) VALUES ('a', 'b')": true,
		"INSERT INTO t (code3) VALUES ('a')":             false,
		"INSERT INTO t (late2) VALUES ('b')":             false,
	} {
		if _, err := f.db.Exec(bg, sql); (err == nil) != fine {
			t.Errorf("%s: %v", sql, err)
		}
	}
}

func TestRowLevelSecurityAndPrivileges(t *testing.T) {
	server := pgtest.Server(t)
	role := pgtest.Role(t, server)
	f := newFixture(t, `
		CREATE TABLE secured (id int); ALTER TABLE secured ENABLE ROW LEVEL SECURITY;
		CREATE TABLE partly (id int, secret int);
		CREATE TABLE closed (id int);
		GRANT INSERT ON secured TO `+role.Username+`;
		GRANT INSERT (id) ON partly TO `+role.Username, func(c *model.Connection) {
		c.Username, c.Password = role.Username, role.Password
	})

	if got, err := f.svc.Table(bg, f.target("secured")); err != nil || !strings.Contains(got.Refusal, "Row-level") {
		t.Errorf("secured: %+v, %v", got, err)
	}
	if got, err := f.svc.Table(bg, f.target("closed")); err != nil || !strings.Contains(got.Refusal, "No column") {
		t.Errorf("closed: %+v, %v", got, err)
	}
	got, err := f.svc.Table(bg, f.target("partly"))
	if err != nil || got.Refusal != "" || got.Columns[0].Excluded != "" || got.Columns[1].Excluded == "" {
		t.Errorf("partly: %+v, %v", got, err)
	}
	if p, err := f.run(f.spec("partly", "id"), "id\n1\n"); err != nil || p.Rows != 1 {
		t.Errorf("import with a column privilege: %+v, %v", p, err)
	}
}

func TestReadOnlyAndProduction(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int)`, func(c *model.Connection) { c.ReadOnly = true })
	if got, err := f.svc.Table(bg, f.target("t")); err != nil || got.Refusal != msgReadOnly {
		t.Errorf("table: %+v, %v", got, err)
	}
	spec := f.spec("t", "id")
	spec.Confirmed = true
	if _, err := f.run(spec, "id\n1\n"); err == nil || err.Error() != msgReadOnly {
		t.Errorf("read only: %v", err)
	}

	f = newFixture(t, `CREATE TABLE t (id int)`, func(c *model.Connection) { c.Production = true })
	spec = f.spec("t", "id")
	_, err := f.run(spec, "id\n1\n")
	e := apperr.From(err)
	if e == nil || e.Code != apperr.CodeConfirmProduction || e.Detail != `COPY "public"."t" ("id") FROM STDIN` {
		t.Errorf("production: %+v", e)
	}
	if got := f.rows("SELECT * FROM t"); got != "" {
		t.Errorf("written without an answer: %s", got)
	}
	spec.Confirmed = true
	if _, err := f.run(spec, "id\n1\n"); err != nil {
		t.Errorf("confirmed: %v", err)
	}
}

func TestStatementTimeoutDoesNotApply(t *testing.T) {
	f := newFixture(t, `
		CREATE TABLE t (id int);
		CREATE FUNCTION slow() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(1.5); RETURN NEW; END';
		CREATE TRIGGER slow BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION slow()`,
		func(c *model.Connection) { c.StatementTimeout = 1 })
	if _, err := f.run(f.spec("t", "id"), "id\n1\n"); err != nil {
		t.Error(err)
	}
}

// bigFile writes n rows of about 50 bytes.
func bigFile(t *testing.T, n int) File {
	t.Helper()
	path := filepath.Join(t.TempDir(), "big.csv")
	out, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	w := bufio.NewWriter(out)
	fmt.Fprintln(w, "id,name,note")
	for i := range n {
		fmt.Fprintf(w, "%d,name %d,\"a note, with a comma and \"\"quotes\"\"\"\n", i, i)
	}
	if err := errors.Join(w.Flush(), out.Close()); err != nil {
		t.Fatal(err)
	}
	f, _, err := Choose(path)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func TestCancelLeavesNoRow(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int, name text, note text)`)
	file := bigFile(t, 1_000_000)
	ctx, cancel := context.WithCancel(bg)
	defer cancel()
	sent := int64(0)
	err := f.svc.Import(ctx, f.spec("t", "id", "name", "note"), file, func(p Progress) {
		sent = p.Rows
		cancel()
	})
	e := apperr.From(err)
	if e == nil || e.Code != apperr.CodeCancelled || sent == 0 || sent == 1_000_000 {
		t.Fatalf("error %+v after %d rows", e, sent)
	}
	if got := f.rows("SELECT count(*) FROM t"); got != "(0)" {
		t.Errorf("rows left: %s", got)
	}
}

// An import waiting for the table is stopped as well.
func TestCancelWhileTheTableIsLocked(t *testing.T) {
	f := newFixture(t, `CREATE TABLE t (id int)`)
	if _, err := f.db.Exec(bg, "BEGIN; LOCK TABLE t"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(bg, time.Second)
	defer cancel()
	started := time.Now()
	err := f.svc.Import(ctx, f.spec("t", "id"), writeFile(t, "id\n1\n"), func(Progress) {})
	if e := apperr.From(err); e == nil || e.Code != apperr.CodeCancelled || time.Since(started) > 4*time.Second {
		t.Errorf("error %+v after %v", e, time.Since(started))
	}
	if _, err := f.db.Exec(bg, "ROLLBACK"); err != nil {
		t.Fatal(err)
	}
	if got := f.rows("SELECT * FROM t"); got != "" {
		t.Errorf("rows left: %s", got)
	}
}

func TestLosingTheConnection(t *testing.T) {
	server := pgtest.Server(t)
	role := pgtest.Role(t, server)
	f := newFixture(t, `CREATE TABLE t (id int, name text, note text); GRANT INSERT ON t TO `+role.Username,
		func(c *model.Connection) { c.Username, c.Password = role.Username, role.Password })
	killed := false
	err := f.svc.Import(bg, f.spec("t", "id", "name", "note"), bigFile(t, 1_000_000), func(Progress) {
		if !killed {
			killed = true
			pgtest.TerminateBackends(t, server, role.Username)
		}
	})
	e := apperr.From(err)
	if e == nil || e.Code != apperr.CodeConnRefused || !strings.Contains(e.Message, "Nothing was written") {
		t.Errorf("error %+v", e)
	}
	if got := f.rows("SELECT count(*) FROM t"); got != "(0)" {
		t.Errorf("rows left: %s", got)
	}
}

// A connection that goes while the server saves leaves the outcome open.
func TestLosingTheConnectionDuringCommit(t *testing.T) {
	server := pgtest.Server(t)
	role := pgtest.Role(t, server)
	f := newFixture(t, `
		CREATE TABLE t (id int);
		CREATE FUNCTION slow() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(20); RETURN NULL; END';
		CREATE CONSTRAINT TRIGGER slow AFTER INSERT ON t DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION slow();
		GRANT INSERT ON t TO `+role.Username,
		func(c *model.Connection) { c.Username, c.Password = role.Username, role.Password })
	go func() {
		for range 100 {
			time.Sleep(50 * time.Millisecond)
			var busy bool
			if f.db.QueryRow(bg, "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE usename = $1 AND query = 'COMMIT' AND state = 'active')", role.Username).Scan(&busy) == nil && busy {
				pgtest.TerminateBackends(t, server, role.Username)
				return
			}
		}
	}()
	_, err := f.run(f.spec("t", "id"), "id\n1\n")
	e := apperr.From(err)
	if e == nil || e.Code != apperr.CodeConnRefused || !strings.Contains(e.Message, "may have been saved") {
		t.Errorf("error %+v", e)
	}
}

func TestLargeFileTakesLittleMemory(t *testing.T) {
	f := newFixture(t, `CREATE UNLOGGED TABLE t (id int, name text, note text)`)
	file := bigFile(t, 2_000_000)

	heap := func() uint64 {
		runtime.GC()
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		return m.HeapAlloc
	}
	before, most, reports := heap(), uint64(0), 0
	started := time.Now()
	var last Progress
	err := f.svc.Import(bg, f.spec("t", "id", "name", "note"), file, func(p Progress) {
		last = p
		if reports++; reports%5 == 0 {
			most = max(most, heap())
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%d MB in %v, %d reports, heap %d KB before and %d KB at most", file.Size>>20, time.Since(started), reports, before>>10, most>>10)
	if most > before+8<<20 {
		t.Errorf("the heap grew from %d to %d bytes for a file of %d", before, most, file.Size)
	}
	if last.Rows != 2_000_000 || f.rows("SELECT count(*) FROM t") != "(2000000)" {
		t.Errorf("rows %+v", last)
	}
}
