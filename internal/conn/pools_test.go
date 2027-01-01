package conn

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Tests of the pools. Those that need PostgreSQL are skipped without
// PURESQL_TEST_PORT, see pgtest. They create databases with a unique name and
// drop them again, and never touch the existing ones.

// pingDatabase reaches a database of the active connection's server.
func pingDatabase(svc *Service, database string) error {
	c, err := svc.Active(bg)
	if err != nil {
		return err
	}

	return svc.WithPool(bg, c, database, func(pool *pgxpool.Pool) error {
		var n int
		return pool.QueryRow(bg, "SELECT 1").Scan(&n)
	})
}

// count counts the rows of items in the database of the saved connection id.
func count(svc *Service, id string) error {
	c, err := svc.Resolve(bg, id)
	if err != nil {
		return err
	}

	return svc.WithPool(bg, c, c.EffectiveDatabase(), func(pool *pgxpool.Pool) error {
		var n int
		return pool.QueryRow(bg, "SELECT count(*) FROM items").Scan(&n)
	})
}

// shortIdle makes pools that nobody uses go away after d, for this test.
func shortIdle(t *testing.T, d time.Duration) {
	t.Helper()
	old := poolIdleTimeout
	poolIdleTimeout = d
	t.Cleanup(func() { poolIdleTimeout = old })
}

// activate makes conn the active connection, closing everything at the end.
func activate(t *testing.T, svc *Service, conn model.Connection) {
	t.Helper()
	if err := svc.SetActive(bg, conn); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { svc.Close() })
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
	server := pgtest.Server(t)
	svc, saved := testService(t, server)
	activate(t, svc, saved)
	conn, err := svc.Resolve(bg, saved.Uuid.String())
	if err != nil {
		t.Fatal(err)
	}

	a, err := svc.acquire(bg, conn, "postgres")
	if err != nil {
		t.Fatal(err)
	}
	b, err := svc.acquire(bg, conn, "postgres")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.release(a)
	defer svc.release(b)

	if a != b || a.pool != b.pool {
		t.Error("two calls for the same connection and database opened two pools")
	}
	// Everything the service does for this connection goes through that pool.
	if err := ping(svc); err != nil {
		t.Fatal(err)
	}
	if err := pingDatabase(svc, "postgres"); err != nil {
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
	server := pgtest.Server(t)
	svc, saved := testService(t, server)
	t.Cleanup(func() { svc.Close() })
	conn, err := svc.Resolve(bg, saved.Uuid.String())
	if err != nil {
		t.Fatal(err)
	}

	entries := make([]*poolEntry, 16)
	var wg sync.WaitGroup
	for i := range entries {
		wg.Add(1)
		go func() {
			defer wg.Done()
			e, err := svc.acquire(bg, conn, "postgres")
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
	server := pgtest.Server(t)
	other := pgtest.CreateDatabase(t, server, "own")
	svc, saved := testService(t, server)
	activate(t, svc, saved)
	conn, _ := svc.Resolve(bg, saved.Uuid.String())

	main, err := svc.acquire(bg, conn, "postgres")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.release(main)
	second, err := svc.acquire(bg, conn, other)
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
	server := pgtest.Server(t)
	other := pgtest.CreateDatabase(t, server, "evict")
	svc, saved := testService(t, server)
	activate(t, svc, saved)

	if err := pingDatabase(svc, other); err != nil {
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
	if err := ping(svc); err != nil {
		t.Errorf("use after eviction: %v", err)
	}
	// Used again, the other database gets a new pool.
	if err := pingDatabase(svc, other); err != nil {
		t.Errorf("use after eviction: %v", err)
	}
}

func TestPoolInUseIsNotEvicted(t *testing.T) {
	const idle = 150 * time.Millisecond
	shortIdle(t, idle)
	server := pgtest.Server(t)
	other := pgtest.CreateDatabase(t, server, "busy")
	svc, saved := testService(t, server)
	activate(t, svc, saved)
	conn, _ := svc.Resolve(bg, saved.Uuid.String())

	e, err := svc.acquire(bg, conn, other)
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
	// The pool leaves the set first and is closed right after.
	eventually(t, 5*time.Second, "the evicted pool to close", func() bool { return e.pool.Ping(context.Background()) != nil })
}

func TestSwitchRetiresPoolsAfterUsersAreDone(t *testing.T) {
	server := pgtest.Server(t)
	other := pgtest.CreateDatabase(t, server, "switch")
	svc, a := testService(t, server)
	b := save(t, svc, server)
	activate(t, svc, a)
	connA, _ := svc.Resolve(bg, a.Uuid.String())

	held, err := svc.acquire(bg, connA, other)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.SetActive(bg, b); err != nil {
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
	server := pgtest.Server(t)
	other := pgtest.CreateDatabase(t, server, "conc")
	pgtest.AdminIn(t, server, other, `CREATE TABLE items (id int PRIMARY KEY, label text)`)
	pgtest.AdminIn(t, server, other, `INSERT INTO items VALUES (1, 'a'), (2, 'b')`)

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
					report("active database", ping(svc))
				case 1:
					report("other database", pingDatabase(svc, other))
				case 2:
					report("count on b", count(svc, b.Uuid.String()))
				default:
					report("count on b again", count(svc, b.Uuid.String()))
				}
			}
		}()
	}
	for i := range 30 {
		next := a
		if i%2 == 0 {
			next = b
		}
		report("SetActiveConnection", svc.SetActive(bg, next))
	}
	close(stop)
	wg.Wait()

	// With nobody left using them, the previous connection has no pool.
	report("final switch", svc.SetActive(bg, b))
	if svc.hasPool(a.Uuid, "postgres") {
		t.Error("the pool of the previous connection is still open")
	}
}

func TestPasswordWithReservedCharactersThroughTheService(t *testing.T) {
	server := pgtest.Server(t)
	role := pgtest.UniqueName("role")
	const password = "p@ss:w/rd?#% x"
	pgtest.Admin(t, server, `CREATE ROLE `+role+` LOGIN PASSWORD '`+password+`'`)
	t.Cleanup(func() { pgtest.Admin(t, server, `DROP ROLE `+role) })

	svc, _ := newService(t)
	t.Cleanup(func() { svc.Close() })
	special := server
	special.Username = role
	special.Password = ""
	special.Name = "special"

	// The real connection test, with the database defaulting to postgres.
	if _, err := svc.Add(bg, special, creds(password)); err != nil {
		t.Fatalf("AddConnection: %v", err)
	}
	conns, _ := svc.List(bg)
	if err := svc.SetActive(bg, conns[0]); err != nil {
		t.Fatalf("SetActiveConnection: %v", err)
	}
	c, err := svc.Resolve(bg, conns[0].Uuid.String())
	if err != nil {
		t.Fatal(err)
	}
	var user string
	err = svc.WithPool(bg, c, c.EffectiveDatabase(), func(pool *pgxpool.Pool) error {
		return pool.QueryRow(bg, "SELECT current_user").Scan(&user)
	})
	if err != nil || user != role {
		t.Errorf("current_user = %q, %v, want %s", user, err, role)
	}
}

func TestSSLModesAgainstTheServer(t *testing.T) {
	server := pgtest.Server(t)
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
		err := TestConnection(context.Background(), c, nil)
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
			if e, err := svc.acquire(bg, conn, "postgres"); err == nil {
				svc.release(e)
				t.Error("acquire succeeded without a server")
			}
		}()
	}
	wg.Wait()

	if n := svc.poolCount(); n != 0 {
		t.Errorf("%d pools left after failed opens", n)
	}
	svc.Close() // returns at once: nothing is draining
}

func TestAcquireAfterClose(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())
	svc.Close()

	_, err := svc.acquire(bg, model.Connection{Host: "127.0.0.1", Port: 1}, "postgres")
	if !errors.Is(err, errClosed) {
		t.Errorf("err = %v, want errClosed", err)
	}
}
