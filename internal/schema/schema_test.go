package schema

import (
	"context"
	"errors"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	"pureSQL/internal/conn"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"
	"pureSQL/internal/query"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"
)

// The tests that need PostgreSQL are skipped without PURESQL_TEST_PORT, see
// pgtest.

var bg = context.Background()

// newService returns a connection service on a temporary store and an
// in-memory secrets store. It is closed when the test ends.
func newService(t *testing.T) *conn.Service {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	svc := conn.New(st, secrets.NewMemory())
	t.Cleanup(svc.Close)

	return svc
}

// add saves c through the real Add, which also tests it against the server,
// and returns it as the frontend sees it.
func add(t *testing.T, svc *conn.Service, c model.Connection) model.Connection {
	t.Helper()
	c.Name = pgtest.UniqueName("conn")
	if _, err := svc.Add(bg, c, c.Password); err != nil {
		t.Fatal(err)
	}
	saved, err := svc.List(bg)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range saved {
		if s.Name == c.Name {
			return s
		}
	}
	t.Fatalf("connection %q not listed", c.Name)

	return model.Connection{}
}

func activate(t *testing.T, svc *conn.Service, c model.Connection) {
	t.Helper()
	if err := svc.SetActive(bg, c); err != nil {
		t.Fatal(err)
	}
}

func TestDatabasesSkipsTemplatesAndClosedDatabases(t *testing.T) {
	server := pgtest.Server(t)
	open := pgtest.CreateDatabase(t, server, "open")
	closed := pgtest.CreateDatabase(t, server, "closed")
	template := pgtest.CreateDatabase(t, server, "tmpl")
	pgtest.Admin(t, server, `ALTER DATABASE `+closed+` ALLOW_CONNECTIONS false`)
	pgtest.Admin(t, server, `ALTER DATABASE `+template+` IS_TEMPLATE true`)
	// Cleanups run last in first out: this one runs before the drops.
	t.Cleanup(func() {
		pgtest.Admin(t, server, `ALTER DATABASE `+template+` IS_TEMPLATE false`)
	})

	svc := newService(t)
	activate(t, svc, add(t, svc, server))

	dbs, err := New(svc).Databases(bg)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, d := range dbs {
		names = append(names, d.Name)
	}
	for _, want := range []string{"postgres", open} {
		if !slices.Contains(names, want) {
			t.Errorf("%q missing from %v", want, names)
		}
	}
	for _, unwanted := range []string{"template0", "template1", closed, template} {
		if slices.Contains(names, unwanted) {
			t.Errorf("%q listed, want it left out: %v", unwanted, names)
		}
	}
	if !slices.IsSorted(names) {
		t.Errorf("names are not ordered: %v", names)
	}
	for _, d := range dbs {
		if d.Tables == nil && d.Name == open {
			// an empty database lists no tables, and the frontend maps over it
			t.Errorf("%s: Tables is nil", d.Name)
		}
	}
}

func TestTablesAndTableInfoUseTheConnectionsDatabase(t *testing.T) {
	server := pgtest.Server(t)
	other := pgtest.CreateDatabase(t, server, "schema")
	pgtest.AdminIn(t, server, other, `CREATE TABLE items (id int PRIMARY KEY, label text)`)

	svc := newService(t)
	inOther := server
	inOther.Database = other
	savedOther := add(t, svc, inOther)
	savedDefault := add(t, svc, server)
	s := New(svc)

	tables, err := s.Tables(bg, savedOther.Uuid.String())
	if err != nil || !slices.Equal(tables, []string{"items"}) {
		t.Errorf("Tables = %v, %v", tables, err)
	}
	info, err := s.TableInfo(bg, savedOther.Uuid.String())
	if err != nil || len(info) != 1 || info[0].Name != "items" || !slices.Equal(info[0].Columns, []string{"id", "label"}) {
		t.Errorf("TableInfo = %+v, %v", info, err)
	}
	if tables, err := s.Tables(bg, savedDefault.Uuid.String()); err != nil || slices.Contains(tables, "items") {
		t.Errorf("Tables of the default database = %v, %v", tables, err)
	}

	// TablesFor works on the active connection's server, and an empty name is
	// the connection's own database.
	activate(t, svc, savedOther)
	if tables, err := s.TablesFor(bg, ""); err != nil || !slices.Equal(tables, []string{"items"}) {
		t.Errorf("TablesFor(\"\") = %v, %v", tables, err)
	}
	if tables, err := s.TablesFor(bg, other); err != nil || !slices.Equal(tables, []string{"items"}) {
		t.Errorf("TablesFor(%q) = %v, %v", other, tables, err)
	}
	if tables, err := s.TablesFor(bg, "postgres"); err != nil || slices.Contains(tables, "items") {
		t.Errorf("TablesFor(postgres) = %v, %v", tables, err)
	}
}

// Stands in for a server restart, an idle timeout or a laptop waking from sleep.
func TestDatabasesRecoverAfterServerDropsConnections(t *testing.T) {
	admin := pgtest.Server(t)
	server := pgtest.Role(t, admin) // so that only its sessions are ended
	svc := newService(t)
	activate(t, svc, add(t, svc, server))
	s := New(svc)
	if _, err := s.Databases(bg); err != nil {
		t.Fatalf("before drop: %v", err)
	}

	pgtest.TerminateBackends(t, admin, server.Username)
	// pgxpool pings a connection before reuse once it has been idle for a second.
	time.Sleep(1500 * time.Millisecond)

	for i := range 3 {
		if _, err := s.Databases(bg); err != nil {
			t.Errorf("call %d after drop: %v", i+1, err)
		}
	}
}

// Requests keep working while the active connection changes between two
// connections that use different databases. Run with -race.
func TestConcurrentUseWhileSwitchingActiveConnection(t *testing.T) {
	server := pgtest.Server(t)
	other := pgtest.CreateDatabase(t, server, "conc")
	pgtest.AdminIn(t, server, other, `CREATE TABLE items (id int PRIMARY KEY, label text)`)
	pgtest.AdminIn(t, server, other, `INSERT INTO items VALUES (1, 'a'), (2, 'b')`)

	svc := newService(t)
	a := add(t, svc, server)
	second := server
	second.Database = other
	b := add(t, svc, second)
	activate(t, svc, a)
	s, eng := New(svc), query.NewEngine(svc, query.DefaultBudget)
	defer eng.Close()

	stop := make(chan struct{})
	var wg sync.WaitGroup
	report := func(what string, err error) {
		if err != nil {
			t.Errorf("%s: %v", what, err)
		}
	}
	for i := range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				switch i % 4 {
				case 0:
					_, err := s.Databases(bg)
					report("Databases", err)
				case 1:
					_, err := s.TablesFor(bg, other)
					report("TablesFor", err)
				case 2:
					report("Run", runOnASession(eng, b.Uuid.String()))
				default:
					_, err := s.TableInfo(bg, b.Uuid.String())
					report("TableInfo", err)
				}
			}
		}()
	}
	for i := range 30 {
		next := a
		if i%2 == 0 {
			next = b
		}
		report("SetActive", svc.SetActive(bg, next))
	}
	close(stop)
	wg.Wait()
}

// runOnASession opens a session, runs a query on it and closes it.
func runOnASession(eng *query.Engine, connUUID string) error {
	sess, err := eng.Open(bg, connUUID, "")
	if err != nil {
		return err
	}
	defer sess.Close(bg)
	_, err = sess.Run(bg, query.Request{SQL: "SELECT count(*) FROM items"})
	return err
}

func TestUnavailableService(t *testing.T) {
	cause := errors.New("disk is full")
	s := New(conn.Unavailable(cause))

	calls := map[string]func() error{
		"Databases": func() error { _, err := s.Databases(bg); return err },
		"TablesFor": func() error { _, err := s.TablesFor(bg, "x"); return err },
		"Tables":    func() error { _, err := s.Tables(bg, "x"); return err },
		"TableInfo": func() error { _, err := s.TableInfo(bg, "x"); return err },
	}
	for name, call := range calls {
		err := call()
		if !errors.Is(err, model.ErrUnavailable) || !errors.Is(err, cause) {
			t.Errorf("%s: err = %v, want ErrUnavailable wrapping the cause", name, err)
		}
	}
}

func TestMissingPasswordAndUnknownConnection(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "y.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	// A connection without a secret, as after a restart without a keyring.
	svc := conn.New(st, secrets.NewMemory())
	defer svc.Close()
	const id = "0b6f3a4e-8f7e-4d6f-9d47-5f1f4b8f0c11"
	if err := st.SaveConnection(bg, store.Connection{ID: id, Name: "c", Type: "postgres", Host: "127.0.0.1", Port: 1, Username: "u"}); err != nil {
		t.Fatal(err)
	}
	s := New(svc)

	if _, err := s.Tables(bg, id); !errors.Is(err, model.ErrPasswordRequired) {
		t.Errorf("Tables: err = %v, want ErrPasswordRequired", err)
	}
	if _, err := s.TableInfo(bg, id); !errors.Is(err, model.ErrPasswordRequired) {
		t.Errorf("TableInfo: err = %v, want ErrPasswordRequired", err)
	}
	if _, err := s.Tables(bg, "not-a-connection"); !errors.Is(err, model.ErrConnectionNotFound) {
		t.Errorf("Tables: err = %v, want ErrConnectionNotFound", err)
	}
	if _, err := s.Databases(bg); err == nil {
		t.Error("Databases without an active connection succeeded")
	}
}
