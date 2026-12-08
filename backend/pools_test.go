package backend

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"pureSQL/internal/model"

	"github.com/jackc/pgx/v5"
)

// Tests of the pools. Those that need PostgreSQL are skipped without
// PURESQL_TEST_PORT, see testServer. They create databases with a unique name
// and drop them again, and never touch the existing ones.

// uniqueName returns an identifier that is safe to use unquoted.
func uniqueName(prefix string) string {
	b := make([]byte, 6)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return "puresql_t_" + prefix + "_" + hex.EncodeToString(b)
}

// createDatabase creates a database with a unique name, and drops it when the
// test ends. Pools of the test are closed by then, and FORCE covers the rest.
func createDatabase(t *testing.T, server model.Connection, prefix string) string {
	t.Helper()
	name := uniqueName(prefix)
	admin(t, server, `CREATE DATABASE `+name)
	t.Cleanup(func() { admin(t, server, `DROP DATABASE IF EXISTS `+name+` WITH (FORCE)`) })

	return name
}

// adminIn runs a statement in another database of the server.
func adminIn(t *testing.T, server model.Connection, database, sql string) {
	t.Helper()
	server.Database = database
	admin(t, server, sql)
}

// shortIdle makes pools that nobody uses go away after d, for this test.
func shortIdle(t *testing.T, d time.Duration) {
	t.Helper()
	old := poolIdleTimeout
	poolIdleTimeout = d
	t.Cleanup(func() { poolIdleTimeout = old })
}

// activate makes conn the active connection, closing everything at the end.
func activate(t *testing.T, svc *ConnectionService, conn model.Connection) {
	t.Helper()
	if err := svc.SetActiveConnection(conn); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { Close(svc) })
}

func eventually(t *testing.T, within time.Duration, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(within)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestPoolIsReusedForTheSameConnectionAndDatabase(t *testing.T) {
	server := testServer(t)
	svc, saved := testService(t, server)
	activate(t, svc, saved)
	conn, err := svc.connectionWithPassword(saved.Uuid.String())
	if err != nil {
		t.Fatal(err)
	}

	a, err := svc.acquire(context.Background(), conn, "postgres")
	if err != nil {
		t.Fatal(err)
	}
	b, err := svc.acquire(context.Background(), conn, "postgres")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.release(a)
	defer svc.release(b)

	if a != b || a.pool != b.pool {
		t.Error("two calls for the same connection and database opened two pools")
	}
	// Everything the service does for this connection goes through that pool.
	if _, err := svc.ListDatabase(); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ListTables(saved.Uuid.String()); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Query(saved.Uuid.String(), "SELECT 1"); err != nil {
		t.Fatal(err)
	}
	if n := svc.hasPool(saved.Uuid, "postgres"); !n {
		t.Error("no pool for postgres")
	}
	if a.pool.Config().MaxConns != 4 {
		t.Errorf("MaxConns = %d, want 4", a.pool.Config().MaxConns)
	}
}

func TestConcurrentAcquireOpensOnePool(t *testing.T) {
	server := testServer(t)
	svc, saved := testService(t, server)
	t.Cleanup(func() { Close(svc) })
	conn, err := svc.connectionWithPassword(saved.Uuid.String())
	if err != nil {
		t.Fatal(err)
	}

	entries := make([]*poolEntry, 16)
	var wg sync.WaitGroup
	for i := range entries {
		wg.Add(1)
		go func() {
			defer wg.Done()
			e, err := svc.acquire(context.Background(), conn, "postgres")
			if err != nil {
				t.Error(err)
				return
			}
			entries[i] = e
		}()
	}
	wg.Wait()

	for _, e := range entries {
		if e == nil {
			continue
		}
		if e != entries[0] {
			t.Fatal("concurrent callers did not share one pool")
		}
		svc.release(e)
	}
	if n := svc.poolCount(); n != 1 {
		t.Errorf("%d pools, want 1", n)
	}
}

func TestDifferentDatabaseHasItsOwnPool(t *testing.T) {
	server := testServer(t)
	other := createDatabase(t, server, "own")
	svc, saved := testService(t, server)
	activate(t, svc, saved)
	conn, _ := svc.connectionWithPassword(saved.Uuid.String())

	main, err := svc.acquire(context.Background(), conn, "postgres")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.release(main)
	second, err := svc.acquire(context.Background(), conn, other)
	if err != nil {
		t.Fatal(err)
	}
	defer svc.release(second)

	if main.pool == second.pool {
		t.Fatal("two databases share a pool")
	}
	if got := second.pool.Config().ConnConfig.Database; got != other {
		t.Errorf("pool database = %q, want %q", got, other)
	}
	var current string
	if err := second.pool.QueryRow(context.Background(), "SELECT current_database()").Scan(&current); err != nil || current != other {
		t.Errorf("current_database = %q, %v, want %q", current, err, other)
	}
	if main.primary != true || second.primary != false {
		t.Errorf("primary = %v, %v, want true, false", main.primary, second.primary)
	}
}

func TestIdlePoolOfAnotherDatabaseIsEvicted(t *testing.T) {
	const idle = 200 * time.Millisecond
	shortIdle(t, idle)
	server := testServer(t)
	other := createDatabase(t, server, "evict")
	svc, saved := testService(t, server)
	activate(t, svc, saved)

	if _, err := svc.ListTableForDatabase(other); err != nil {
		t.Fatal(err)
	}
	if !svc.hasPool(saved.Uuid, other) {
		t.Fatal("no pool for the other database after use")
	}

	eventually(t, 5*time.Second, "the idle pool to be evicted", func() bool { return !svc.hasPool(saved.Uuid, other) })

	// The connection's own database stays, however long it is idle.
	time.Sleep(3 * idle)
	if !svc.hasPool(saved.Uuid, "postgres") {
		t.Error("the pool of the connection's own database was evicted")
	}
	if _, err := svc.ListDatabase(); err != nil {
		t.Errorf("ListDatabase after eviction: %v", err)
	}
	// Used again, the other database gets a new pool.
	if _, err := svc.ListTableForDatabase(other); err != nil {
		t.Errorf("use after eviction: %v", err)
	}
}

func TestPoolInUseIsNotEvicted(t *testing.T) {
	const idle = 150 * time.Millisecond
	shortIdle(t, idle)
	server := testServer(t)
	other := createDatabase(t, server, "busy")
	svc, saved := testService(t, server)
	activate(t, svc, saved)
	conn, _ := svc.connectionWithPassword(saved.Uuid.String())

	e, err := svc.acquire(context.Background(), conn, other)
	if err != nil {
		t.Fatal(err)
	}

	time.Sleep(6 * idle) // many sweeps
	if !svc.hasPool(saved.Uuid, other) {
		t.Fatal("a pool in use was evicted")
	}
	if err := e.pool.Ping(context.Background()); err != nil {
		t.Fatalf("pool in use was closed: %v", err)
	}

	svc.release(e)
	eventually(t, 5*time.Second, "the released pool to be evicted", func() bool { return !svc.hasPool(saved.Uuid, other) })
	if err := e.pool.Ping(context.Background()); err == nil {
		t.Error("the evicted pool is still open")
	}
}

func TestSwitchRetiresPoolsAfterUsersAreDone(t *testing.T) {
	server := testServer(t)
	other := createDatabase(t, server, "switch")
	svc, a := testService(t, server)
	b := save(t, svc, server)
	activate(t, svc, a)
	connA, _ := svc.connectionWithPassword(a.Uuid.String())

	held, err := svc.acquire(context.Background(), connA, other)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.SetActiveConnection(b); err != nil {
		t.Fatal(err)
	}

	if svc.hasPool(a.Uuid, "postgres") || svc.hasPool(a.Uuid, other) {
		t.Error("the previous connection still has pools in the set")
	}
	if !svc.hasPool(b.Uuid, "postgres") {
		t.Error("the new connection has no pool")
	}
	// A caller that still holds a pool of the previous connection keeps it.
	if err := held.pool.Ping(context.Background()); err != nil {
		t.Fatalf("pool in use was closed by the switch: %v", err)
	}
	svc.release(held)
	eventually(t, 5*time.Second, "the retired pool to close", func() bool {
		return held.pool.Ping(context.Background()) != nil
	})
}

// Requests keep working while the active connection changes between two
// connections that use different databases. Run with -race.
func TestConcurrentUseWhileSwitchingActiveConnection(t *testing.T) {
	server := testServer(t)
	other := createDatabase(t, server, "conc")
	adminIn(t, server, other, `CREATE TABLE items (id int PRIMARY KEY, label text)`)
	adminIn(t, server, other, `INSERT INTO items VALUES (1, 'a'), (2, 'b')`)

	svc, a := testService(t, server)
	second := server
	second.Database = other
	b := save(t, svc, second)
	activate(t, svc, a)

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
					_, err := svc.ListDatabase()
					report("ListDatabase", err)
				case 1:
					_, err := svc.ListTableForDatabase(other)
					report("ListTableForDatabase", err)
				case 2:
					_, err := svc.Query(b.Uuid.String(), "SELECT count(*) FROM items")
					report("Query", err)
				default:
					_, err := svc.GetTableInfo(b.Uuid.String())
					report("GetTableInfo", err)
				}
			}
		}()
	}
	for i := range 30 {
		next := a
		if i%2 == 0 {
			next = b
		}
		report("SetActiveConnection", svc.SetActiveConnection(next))
	}
	close(stop)
	wg.Wait()

	// With nobody left using them, the previous connection has no pool.
	report("final switch", svc.SetActiveConnection(b))
	if svc.hasPool(a.Uuid, "postgres") {
		t.Error("the pool of the previous connection is still open")
	}
}

func TestListDatabaseSkipsTemplatesAndClosedDatabases(t *testing.T) {
	server := testServer(t)
	open := createDatabase(t, server, "open")
	closed := createDatabase(t, server, "closed")
	template := createDatabase(t, server, "tmpl")
	admin(t, server, `ALTER DATABASE `+closed+` ALLOW_CONNECTIONS false`)
	admin(t, server, `ALTER DATABASE `+template+` IS_TEMPLATE true`)
	// Cleanups run last in first out: this one runs before the drops.
	t.Cleanup(func() {
		admin(t, server, `ALTER DATABASE `+template+` IS_TEMPLATE false`)
	})

	svc, saved := testService(t, server)
	activate(t, svc, saved)

	dbs, err := svc.ListDatabase()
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

func TestQueryRunsInTheConnectionsDatabase(t *testing.T) {
	server := testServer(t)
	other := createDatabase(t, server, "query")
	adminIn(t, server, other, `CREATE TABLE items (id int PRIMARY KEY, label text)`)
	adminIn(t, server, other, `INSERT INTO items VALUES (1, 'a'), (2, 'b')`)

	svc, _ := newService(t)
	t.Cleanup(func() { Close(svc) })
	inOther := server
	inOther.Database = other
	savedOther := save(t, svc, inOther)
	savedDefault := save(t, svc, server)

	res, err := svc.Query(savedOther.Uuid.String(), "SELECT id, label FROM items ORDER BY id")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Rows) != 2 || len(res.Columns) != 2 || res.Columns[1] != "label" || res.Rows[1][1] != "b" {
		t.Errorf("result = %+v", res)
	}

	for conn, want := range map[string]string{savedOther.Uuid.String(): other, savedDefault.Uuid.String(): "postgres"} {
		res, err := svc.Query(conn, "SELECT current_database()")
		if err != nil || len(res.Rows) != 1 || res.Rows[0][0] != want {
			t.Errorf("current_database = %+v, %v, want %q", res, err, want)
		}
	}

	tables, err := svc.ListTables(savedOther.Uuid.String())
	if err != nil || !slices.Equal(tables, []string{"items"}) {
		t.Errorf("ListTables = %v, %v", tables, err)
	}
	info, err := svc.GetTableInfo(savedOther.Uuid.String())
	if err != nil || len(info) != 1 || info[0].Name != "items" || !slices.Equal(info[0].Columns, []string{"id", "label"}) {
		t.Errorf("GetTableInfo = %+v, %v", info, err)
	}
	if _, err := svc.Query(savedOther.Uuid.String(), "SELECT * FROM no_such_table"); err == nil {
		t.Error("a failing query succeeded")
	}
	// A failed query leaves the pool usable.
	if _, err := svc.Query(savedOther.Uuid.String(), "SELECT 1"); err != nil {
		t.Errorf("after a failed query: %v", err)
	}
}

// Needs a read-only look at an existing database, so it only runs if the
// server has one named shopping_db.
func TestQueryAgainstExistingDatabase(t *testing.T) {
	server := testServer(t)
	var n int
	conn, err := pgx.Connect(context.Background(), server.GetDSN())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(context.Background())
	if err := conn.QueryRow(context.Background(), `SELECT count(*) FROM pg_database WHERE datname = 'shopping_db'`).Scan(&n); err != nil || n == 0 {
		t.Skip("no shopping_db on this server")
	}

	svc, _ := newService(t)
	t.Cleanup(func() { Close(svc) })
	shop := server
	shop.Database = "shopping_db"
	saved := save(t, svc, shop)

	res, err := svc.Query(saved.Uuid.String(), "SELECT current_database()")
	if err != nil || res.Rows[0][0] != "shopping_db" {
		t.Errorf("= %+v, %v", res, err)
	}
}

func TestPasswordWithReservedCharactersThroughTheService(t *testing.T) {
	server := testServer(t)
	role := uniqueName("role")
	const password = "p@ss:w/rd?#% x"
	admin(t, server, `CREATE ROLE `+role+` LOGIN PASSWORD '`+password+`'`)
	t.Cleanup(func() { admin(t, server, `DROP ROLE `+role) })

	svc, _ := newService(t)
	t.Cleanup(func() { Close(svc) })
	special := server
	special.Username = role
	special.Password = ""
	special.Name = "special"

	// The real connection test, with the database defaulting to postgres.
	if err := svc.AddConnection(special, password); err != nil {
		t.Fatalf("AddConnection: %v", err)
	}
	conns, _ := svc.ListConnections()
	if err := svc.SetActiveConnection(conns[0]); err != nil {
		t.Fatalf("SetActiveConnection: %v", err)
	}
	res, err := svc.Query(conns[0].Uuid.String(), "SELECT current_user")
	if err != nil || res.Rows[0][0] != role {
		t.Errorf("current_user = %+v, %v, want %s", res, err, role)
	}
}

func TestSSLModesAgainstTheServer(t *testing.T) {
	server := testServer(t)
	conn, err := pgx.Connect(context.Background(), server.GetDSN())
	if err != nil {
		t.Fatal(err)
	}
	var tls string
	err = conn.QueryRow(context.Background(), "SHOW ssl").Scan(&tls)
	conn.Close(context.Background())
	if err != nil {
		t.Fatal(err)
	}

	for mode, wantOK := range map[string]bool{
		"":        true, // automatic: prefer for a local host, falls back without TLS
		"prefer":  true,
		"disable": true,
		"require": tls == "on", // a server without TLS must be refused, not downgraded
	} {
		c := server
		c.SSLMode = mode
		err := TestConnection(context.Background(), c)
		if wantOK && err != nil {
			t.Errorf("mode %q (server ssl=%s): %v", mode, tls, err)
		}
		if !wantOK && err == nil {
			t.Errorf("mode %q connected to a server without TLS", mode)
		}
	}
}

// An unreachable server gives an error and leaves nothing behind. Needs no
// PostgreSQL: nothing listens on port 1.
func TestFailedOpenLeavesNoPool(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())
	conn := model.Connection{Uuid: save(t, svc, newConn("c", "x")).Uuid, Host: "127.0.0.1", Port: 1, Username: "u", Password: "x"}

	var wg sync.WaitGroup
	for range 6 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if e, err := svc.acquire(context.Background(), conn, "postgres"); err == nil {
				svc.release(e)
				t.Error("acquire succeeded without a server")
			}
		}()
	}
	wg.Wait()

	if n := svc.poolCount(); n != 0 {
		t.Errorf("%d pools left after failed opens", n)
	}
	Close(svc) // returns at once: nothing is draining
}

func TestAcquireAfterClose(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())
	Close(svc)

	_, err := svc.acquire(context.Background(), model.Connection{Host: "127.0.0.1", Port: 1}, "postgres")
	if !errors.Is(err, errClosed) {
		t.Errorf("err = %v, want errClosed", err)
	}
}
