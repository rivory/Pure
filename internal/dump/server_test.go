package dump

import (
	"context"
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/conn"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"
	"pureSQL/internal/pgtest/sshfake"
	"pureSQL/internal/pgtest/tlsfake"
	"pureSQL/internal/secrets"
	"pureSQL/internal/sshtunnel"
	"pureSQL/internal/store"

	"github.com/jackc/pgx/v5"
)

// These tests run the real pg_dump. PURESQL_TEST_PG_DUMP is the one to use, else
// the one the app would find. They are skipped when there is none that can dump
// the server.

var bg = context.Background()

const sshPassword = "needle-ssh"

// dbHost is a name that only the SSH server knows.
const dbHost = "db.internal"

func service(t *testing.T) *conn.Service {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	svc := conn.New(st, secrets.NewMemory())
	svc.UseHostKeys(sshtunnel.NewHostKeys(filepath.Join(t.TempDir(), "known_hosts")))
	t.Cleanup(func() { svc.Close(); st.Close() })
	return svc
}

// saveConn saves a connection, and trusts its SSH server.
func saveConn(t *testing.T, svc *conn.Service, c model.Connection) string {
	t.Helper()
	c.Name = "test"
	creds := model.Credentials{Password: c.Password, SSHSecret: sshPassword}
	saved, err := svc.Add(bg, c, creds)
	if e := apperr.From(err); e != nil && e.SSHHost != nil {
		if err := svc.TrustSSHHost(e.SSHHost.Address, e.SSHHost.Fingerprint); err != nil {
			t.Fatal(err)
		}
		saved, err = svc.Add(bg, c, creds)
	}
	if err != nil {
		t.Fatal(err)
	}
	return saved.Uuid.String()
}

// through makes c go through an SSH server that knows its host as dbHost.
func through(t *testing.T, c model.Connection) model.Connection {
	t.Helper()
	target := net.JoinHostPort(c.Host, "0")
	srv := sshfake.Start(t, sshfake.Options{Password: sshPassword, Forward: func(addr string) (net.Conn, error) {
		host, port, _ := net.SplitHostPort(addr)
		if host != dbHost {
			return nil, errors.New("no such host")
		}
		return net.Dial("tcp", net.JoinHostPort(strings.TrimSuffix(target, ":0"), port))
	}})
	c.Host = dbHost
	if c.SSLMode == "" {
		c.SSLMode = model.SSLPrefer // the server of the tests may have no TLS
	}
	c.SSH = model.SSH{Enabled: true, Host: srv.Host, Port: srv.Port, User: sshfake.User, Auth: model.SSHAuthPassword}
	return c
}

// needPgDump skips the test without a pg_dump for the server.
func needPgDump(t *testing.T, s *Service, id, database string) string {
	t.Helper()
	chosen := os.Getenv("PURESQL_TEST_PG_DUMP")
	tools, err := s.Tools(bg, id, database, chosen)
	if err != nil {
		t.Fatal(err)
	}
	if tools.Tool == nil {
		t.Skipf("no pg_dump %d or newer on this computer for the PostgreSQL %s of the test (found %v): nothing was dumped", tools.Needed, tools.Server, tools.Found)
	}
	t.Logf("server %s, pg_dump %s at %s", tools.Server, tools.Tool.Version, tools.Tool.Path)
	return chosen
}

// needSafe skips a dump as SQL with a pg_dump that may not write it.
func needSafe(t *testing.T, s *Service, id, database, chosen string) {
	t.Helper()
	tools, err := s.Tools(bg, id, database, chosen)
	if err != nil {
		t.Fatal(err)
	}
	if tools.SafeFrom != "" {
		t.Skipf("pg_dump %s has no security fixes, %s has: nothing was dumped as SQL", tools.Tool.Version, tools.SafeFrom)
	}
}

// SQL is refused with a pg_dump that lacks the fixes, and an archive is not. The
// programs are fakes, which only say their version.
func TestSQLIsRefusedWithoutTheFixes(t *testing.T) {
	server := pgtest.Server(t)
	svc := service(t)
	s := New(svc)
	id := saveConn(t, svc, server)
	// As new as any server of the tests, and before its fix.
	fake := script(t, filepath.Join(t.TempDir(), "pg_dump"), "echo 'pg_dump (PostgreSQL) 18.5'")
	s.search = func(string) []string { return []string{fake} }

	tools, err := s.Tools(bg, id, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if tools.Tool == nil {
		t.Skipf("the server is newer than 18: %s", tools.Server)
	}
	if tools.SafeFrom != "18.6" || tools.Install != installCommand(runtime.GOOS, isDebian(), 18, nil) {
		t.Errorf("tools = %+v", tools)
	}
	spec := Spec{ConnUUID: id, Scope: ScopeDatabase, Content: ContentAll, Format: FormatPlain}
	_, err = s.Prepare(bg, spec, "")
	if e := apperr.From(err); e == nil || e.Code != apperr.CodeValidation || e.Message != "SQL needs pg_dump 18.6 or newer, and this one is 18.5. Update it, or make an archive." {
		t.Errorf("SQL = %v", err)
	}
	spec.Format = FormatCustom
	if _, err := s.Prepare(bg, spec, ""); err != nil {
		t.Errorf("an archive = %v", err)
	}

	script(t, fake, "echo 'pg_dump (PostgreSQL) 18.6'")
	spec.Format = FormatPlain
	if _, err := s.Prepare(bg, spec, ""); err != nil {
		t.Errorf("SQL with the fixes = %v", err)
	}
	if tools, err := s.Tools(bg, id, "", ""); err != nil || tools.SafeFrom != "" || tools.Install != "" {
		t.Errorf("with the fixes: %+v, %v", tools, err)
	}
}

// oddPassword needs its escapes in a password file.
const oddPassword = `p:w\d '"$x`

const setup = `
CREATE SCHEMA "Shop.v1*";
CREATE TYPE mood AS ENUM ('ok', 'bad');
CREATE TABLE customers (id serial PRIMARY KEY, name text, mood mood);
INSERT INTO customers (name, mood) SELECT 'customer ' || n, 'ok' FROM generate_series(1, 1000) n;
CREATE TABLE "Shop.v1*"."Or""der.s?" (id int PRIMARY KEY, customer int REFERENCES customers);
INSERT INTO "Shop.v1*"."Or""der.s?" VALUES (1, 1), (2, 2);
-- What the names above would match as patterns.
CREATE SCHEMA "Shop.v1x";
CREATE TABLE "Shop.v1x"."Or""der.sx" (id int);
CREATE TABLE "Shop.v1*"."Or""der.sx" (id int);
CREATE TABLE events (at date, region text, n int) PARTITION BY RANGE (at);
CREATE TABLE events_2026 PARTITION OF events FOR VALUES FROM ('2026-01-01') TO ('2027-01-01') PARTITION BY LIST (region);
CREATE TABLE "Shop.v1x".events_2026_eu PARTITION OF events_2026 FOR VALUES IN ('eu');
CREATE TABLE events_rest PARTITION OF events DEFAULT;
INSERT INTO events VALUES ('2026-05-01', 'eu', 1), ('2028-05-01', 'us', 2);`

// counts are queries and what they give.
type counts map[string]string

func check(t *testing.T, server model.Connection, database string, want counts) {
	t.Helper()
	server.Database = database
	c, err := pgx.Connect(bg, server.GetDSN())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(bg)
	for sql, value := range want {
		var got string
		if err := c.QueryRow(bg, "SELECT ("+sql+")::text").Scan(&got); err != nil || got != value {
			t.Errorf("%s = %q, %v, want %q", sql, got, err, value)
		}
	}
}

const (
	customers = `SELECT count(*) FROM customers`
	orders    = `SELECT count(*) FROM "Shop.v1*"."Or""der.s?"`
	events    = `SELECT sum(n) FROM events`
	relations = `SELECT string_agg(c.relname, ' ' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE relkind IN ('r', 'p') AND nspname !~ '^(pg_|information_schema)'`
)

// Every dump is restored with the command the app shows.
func TestDumpThenRestore(t *testing.T) {
	server := pgtest.Server(t)
	source := pgtest.CreateDatabase(t, server, "dump")
	pgtest.AdminIn(t, server, source, setup)

	// Not a superuser, so its password is asked for whatever the server trusts.
	role := server
	role.Username, role.Password = pgtest.UniqueName("dumper"), oddPassword
	pgtest.Admin(t, server, `CREATE ROLE `+role.Username+` LOGIN SUPERUSER PASSWORD '`+strings.ReplaceAll(oddPassword, "'", "''")+`'`)
	t.Cleanup(func() { pgtest.Admin(t, server, `DROP ROLE `+role.Username) })

	svc := service(t)
	s := New(svc)
	direct := role
	direct.ReadOnly = true // a dump only reads
	direct.Production = true
	ids := map[string]string{"direct": saveConn(t, svc, direct), "through SSH": saveConn(t, svc, through(t, role))}
	chosen := needPgDump(t, s, ids["direct"], source)

	everything := `Or"der.s? Or"der.sx Or"der.sx customers events events_2026 events_2026_eu events_rest`
	for _, tc := range []struct {
		name, way string
		spec      Spec
		before    string // what the new database needs first
		want      counts
	}{
		{"all as SQL", "direct", Spec{Scope: ScopeDatabase, Content: ContentAll, Format: FormatPlain}, "", counts{customers: "1000", orders: "2", events: "3", relations: everything}},
		{"all as an archive", "through SSH", Spec{Scope: ScopeDatabase, Content: ContentAll, Format: FormatCustom}, "", counts{customers: "1000", orders: "2", events: "3", relations: everything}},
		{"structure", "through SSH", Spec{Scope: ScopeDatabase, Content: ContentSchema, Format: FormatPlain}, "", counts{customers: "0", relations: everything}},
		{"data", "direct", Spec{Scope: ScopeTables, Content: ContentData, Format: FormatCustom, Tables: []Table{{"public", "customers"}}},
			`CREATE TYPE mood AS ENUM ('ok', 'bad'); CREATE TABLE customers (id serial PRIMARY KEY, name text, mood mood);`, counts{customers: "1000"}},
		{"one schema with an odd name", "direct", Spec{Scope: ScopeSchemas, Content: ContentAll, Format: FormatCustom, Schemas: []string{"Shop.v1*"}},
			`CREATE TABLE customers (id int PRIMARY KEY); INSERT INTO customers VALUES (1), (2);`, counts{orders: "2", relations: `Or"der.s? Or"der.sx customers`}},
		{"tables, with their partitions", "through SSH", Spec{Scope: ScopeTables, Content: ContentAll, Format: FormatPlain, Tables: []Table{{"public", "events"}, {"Shop.v1*", `Or"der.s?`}}},
			`CREATE SCHEMA "Shop.v1*"; CREATE SCHEMA "Shop.v1x"; CREATE TABLE customers (id int PRIMARY KEY); INSERT INTO customers VALUES (1), (2);`,
			counts{events: "3", orders: "2", relations: `Or"der.s? customers events events_2026 events_2026_eu events_rest`}},
		// It has to be created by the dump, where a new database has it already.
		{"the schema public", "direct", Spec{Scope: ScopeSchemas, Content: ContentAll, Format: FormatPlain, Schemas: []string{"public", "Shop.v1x"}}, "", counts{customers: "1000", events: "3"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tc.spec.ConnUUID, tc.spec.Database = ids[tc.way], source
			if tc.spec.Format == FormatPlain {
				needSafe(t, s, ids["direct"], source, chosen)
			}
			job, err := s.Prepare(bg, tc.spec, chosen)
			if err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(t.TempDir(), "it's a dump.sql")
			var last Progress
			if err := job.Run(bg, path, func(p Progress) { last = p }); err != nil {
				t.Fatalf("%v\n%s", err, apperr.From(err).Detail)
			}
			info, err := os.Stat(path)
			if err != nil || info.Mode().Perm() != 0o600 || last.Bytes != info.Size() {
				t.Errorf("file %v, %v, progress %+v", info, err, last)
			}
			if data := tc.spec.Content != ContentSchema; data != (last.Tables > 0) {
				t.Errorf("progress = %+v", last)
			}

			target := pgtest.CreateDatabase(t, server, "restored")
			if tc.before != "" {
				pgtest.AdminIn(t, server, target, tc.before)
			}
			c, err := svc.Resolve(bg, ids["direct"])
			if err != nil {
				t.Fatal(err)
			}
			restore := strings.Replace(job.RestoreCommand(path), newDatabase, target, 1)
			err = svc.WithExternal(bg, c, target, func(env []string) error {
				cmd := exec.Command("sh", "-c", restore)
				cmd.Env = append(env, "PGOPTIONS=-c default_transaction_read_only=off")
				out, err := cmd.CombinedOutput()
				text := string(out)
				if tc.name == "the schema public" {
					text = strings.Replace(text, `ERROR:  schema "public" already exists`, "", 1)
				}
				if strings.Contains(text, "ERROR") {
					t.Errorf("%s said:\n%s", restore, out)
				}
				return err
			})
			if err != nil {
				t.Errorf("%s: %v", restore, err)
			}
			check(t, server, target, tc.want)
		})
	}

	t.Run("a table that is gone", func(t *testing.T) {
		job, err := s.Prepare(bg, Spec{ConnUUID: ids["direct"], Database: source, Scope: ScopeTables, Content: ContentAll, Format: FormatCustom, Tables: []Table{{"public", "customers"}, {"public", "gone"}}}, chosen)
		if err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(t.TempDir(), "x.sql")
		if e := apperr.From(job.Run(bg, path, none)); e == nil || !strings.Contains(e.Detail, "no matching tables were found") {
			t.Errorf("err = %+v", e)
		}
		only(t, path, "")
	})
	t.Run("a table the role may not read", func(t *testing.T) {
		limited := pgtest.Role(t, server)
		job, err := s.Prepare(bg, Spec{ConnUUID: saveConn(t, svc, limited), Database: source, Scope: ScopeDatabase, Content: ContentAll, Format: FormatCustom}, chosen)
		if err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(t.TempDir(), "x.sql")
		if e := apperr.From(job.Run(bg, path, none)); e == nil || !strings.Contains(e.Detail, "permission denied for") {
			t.Errorf("err = %+v", e)
		}
		only(t, path, "")
	})
}

// A cancel also ends the query of pg_dump on the server, directly and through the
// tunnel.
func TestCancelARealDump(t *testing.T) {
	server := pgtest.Server(t)
	role := pgtest.Role(t, server)
	source := pgtest.CreateDatabase(t, server, "dumpcancel")
	pgtest.AdminIn(t, server, source, `CREATE TABLE locked (id int); GRANT SELECT ON locked TO `+role.Username)
	svc := service(t)
	s := New(svc)
	for name, c := range map[string]model.Connection{"direct": role, "through SSH": through(t, role)} {
		t.Run(name, func(t *testing.T) {
			tmp := t.TempDir()
			t.Setenv("TMPDIR", tmp)
			id := saveConn(t, svc, c)
			chosen := needPgDump(t, s, id, source)
			job, err := s.Prepare(bg, Spec{ConnUUID: id, Database: source, Scope: ScopeDatabase, Content: ContentAll, Format: FormatCustom}, chosen)
			if err != nil {
				t.Fatal(err)
			}

			// pg_dump waits for this lock until it is cancelled.
			server.Database = source
			admin, err := pgx.Connect(bg, server.GetDSN())
			if err != nil {
				t.Fatal(err)
			}
			defer admin.Close(bg)
			if _, err := admin.Exec(bg, "BEGIN; LOCK TABLE locked IN ACCESS EXCLUSIVE MODE"); err != nil {
				t.Fatal(err)
			}
			waiting := func() (n int) {
				if err := admin.QueryRow(bg, "SELECT count(*) FROM pg_locks WHERE NOT granted AND relation = 'locked'::regclass").Scan(&n); err != nil {
					t.Fatal(err)
				}
				return n
			}
			until := func(want int) {
				t.Helper()
				for end := time.Now().Add(15 * time.Second); waiting() != want; time.Sleep(20 * time.Millisecond) {
					if time.Now().After(end) {
						t.Fatalf("%d queries wait, want %d", waiting(), want)
					}
				}
			}

			ctx, cancel := context.WithCancel(bg)
			defer cancel()
			path := filepath.Join(t.TempDir(), "x.dump")
			ended := make(chan error, 1)
			go func() { ended <- job.Run(ctx, path, none) }()
			until(1)
			cancel()
			if e := apperr.From(<-ended); e == nil || e.Code != apperr.CodeCancelled {
				t.Errorf("err = %v, want CANCELLED", e)
			}
			until(0)
			only(t, path, "")
			only(t, filepath.Join(tmp, "x"), "")
		})
	}
}

// The check of the certificate by libpq, which has its own rules. The server is a
// fake that goes no further than the sign-in.
func TestTheCertificateIsCheckedByPgDump(t *testing.T) {
	tools := inspectAll(bg, search(os.Getenv("PURESQL_TEST_PG_DUMP")))
	if len(tools) == 0 {
		t.Skip("no pg_dump on this computer: the check of the certificate was not tested")
	}
	good := tlsfake.StartWithPassword(t, oddPassword, dbHost)
	other := tlsfake.StartWithPassword(t, oddPassword, "localhost")
	connection := func(srv *tlsfake.Server, mode, root string) model.Connection {
		return model.Connection{Host: srv.Host, Port: srv.Port, Username: "u", Password: oddPassword, SSLMode: mode, SSLRootCert: root, SSHSecret: sshPassword}
	}
	for _, tc := range []struct {
		name   string
		conn   model.Connection
		tunnel bool
		want   string // part of the error, "" once signed in
	}{
		{"verify-full through SSH", connection(good, "verify-full", good.RootPEM), true, ""},
		{"verify-full through SSH, another name", connection(other, "verify-full", other.RootPEM), true, "does not match host name"},
		{"verify-full through SSH, another root", connection(good, "verify-full", tlsfake.OtherRootPEM(t)), true, "certificate verify failed"},
		{"verify-full, another name", connection(good, "verify-full", good.RootPEM), false, "does not match host name"},
		{"verify-ca", connection(good, "verify-ca", good.RootPEM), false, ""},
		{"verify-ca, another root", connection(good, "verify-ca", tlsfake.OtherRootPEM(t)), false, "certificate verify failed"},
		{"require", connection(good, "require", ""), false, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc := service(t)
			c := tc.conn
			if tc.tunnel {
				c = through(t, c)
			}
			spec := Spec{Scope: ScopeDatabase, Content: ContentAll, Format: FormatPlain}
			args, err := spec.args()
			if err != nil {
				t.Fatal(err)
			}
			job := &Job{tool: tools[0], database: "d", spec: spec, args: args, conn: c, svc: New(svc)}
			path := filepath.Join(t.TempDir(), "x.sql")
			err = job.Run(bg, path, none)
			if e := apperr.From(err); e.SSHHost != nil {
				if err := svc.TrustSSHHost(e.SSHHost.Address, e.SSHHost.Fingerprint); err != nil {
					t.Fatal(err)
				}
				err = job.Run(bg, path, none)
			}
			e := apperr.From(err)
			if e == nil {
				t.Fatal("a dump of a server that is not one")
			}
			if tc.want != "" && !strings.Contains(e.Detail, tc.want) {
				t.Errorf("detail = %q, want %q", e.Detail, tc.want)
			}
			// Signed in, it fails at the first query.
			if tc.want == "" && (strings.Contains(e.Detail, "certificate") || strings.Contains(e.Detail, "password") || strings.Contains(e.Detail, "connection to server")) {
				t.Errorf("it did not sign in: %q", e.Detail)
			}
			t.Log(e.Detail)
			only(t, path, "")
		})
	}
}
