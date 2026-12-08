package backend

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"pureSQL/backend/model"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// These tests need a disposable PostgreSQL server and are skipped without one.
// They create a role and terminate backends, so never point them at real data.
//
//	PURESQL_TEST_PORT=5432 PURESQL_TEST_PASSWORD=postgres go test ./backend/...
//
// PURESQL_TEST_HOST and PURESQL_TEST_USER default to 127.0.0.1 and postgres.
func testServer(t *testing.T) model.Connection {
	t.Helper()
	port, err := strconv.Atoi(os.Getenv("PURESQL_TEST_PORT"))
	if err != nil {
		t.Skip("PURESQL_TEST_PORT not set")
	}
	env := func(key, fallback string) string {
		if v := os.Getenv(key); v != "" {
			return v
		}
		return fallback
	}
	return model.Connection{
		Host:     env("PURESQL_TEST_HOST", "127.0.0.1"),
		Port:     port,
		Username: env("PURESQL_TEST_USER", "postgres"),
		Password: os.Getenv("PURESQL_TEST_PASSWORD"),
	}
}

// newService returns a service on a temporary store and an in-memory secrets
// store.
func newService(t *testing.T) (*ConnectionService, secrets.Store) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	sec := secrets.NewMemory()
	return NewConnectionService(st, sec), sec
}

// testService returns a service holding server as a saved connection, along
// with that connection as the frontend sees it (no password).
func testService(t *testing.T, server model.Connection) (*ConnectionService, model.Connection) {
	t.Helper()
	svc, _ := newService(t)
	return svc, save(t, svc, server)
}

// save adds the connection to the service's storage the way AddConnection
// does, but without testing it, and returns it as the frontend sees it.
func save(t *testing.T, svc *ConnectionService, conn model.Connection) model.Connection {
	t.Helper()
	conn.Uuid = uuid.New()
	if conn.Type == "" {
		conn.Type = model.Postgres
	}
	if err := svc.secrets.Set(conn.Uuid.String(), conn.Password); err != nil {
		t.Fatal(err)
	}
	if err := svc.store.SaveConnection(context.Background(), toStore(conn)); err != nil {
		t.Fatal(err)
	}
	conn.Password = ""
	return conn
}

// admin runs a statement on a separate connection, outside the service.
func admin(t *testing.T, server model.Connection, sql string) {
	t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, server.GetDSN())
	if err != nil {
		t.Fatalf("admin connect: %v", err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, sql); err != nil {
		t.Fatalf("admin exec: %v", err)
	}
}

// Stands in for a server restart, an idle timeout or a laptop waking from sleep.
func TestRecoversAfterServerDropsConnections(t *testing.T) {
	server := testServer(t)
	svc, saved := testService(t, server)
	if err := svc.SetActiveConnection(saved); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ListDatabase(); err != nil {
		t.Fatalf("before drop: %v", err)
	}

	admin(t, server, `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
		WHERE pid <> pg_backend_pid() AND backend_type = 'client backend'`)
	// pgxpool pings a connection before reuse once it has been idle for a second.
	time.Sleep(1500 * time.Millisecond)

	for i := range 3 {
		if _, err := svc.ListDatabase(); err != nil {
			t.Errorf("call %d after drop: %v", i+1, err)
		}
	}
}

func TestFailedSwitchKeepsPreviousConnection(t *testing.T) {
	server := testServer(t)
	svc, saved := testService(t, server)
	if err := svc.SetActiveConnection(saved); err != nil {
		t.Fatal(err)
	}

	broken := server
	broken.Password = "wrong-password"
	if err := svc.SetActiveConnection(save(t, svc, broken)); err == nil {
		t.Fatal("switching with a wrong password succeeded")
	}

	if _, err := svc.ListDatabase(); err != nil {
		t.Errorf("previous connection unusable: %v", err)
	}
}

// A switch must not fail requests that started on the previous connection.
func TestSwitchingDuringRequests(t *testing.T) {
	server := testServer(t)
	svc, saved := testService(t, server)
	if err := svc.SetActiveConnection(saved); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { Close(svc) })

	stop := make(chan struct{})
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				if _, err := svc.ListDatabase(); err != nil {
					t.Errorf("ListDatabase: %v", err)
					return
				}
			}
		}()
	}
	for range 20 {
		if err := svc.SetActiveConnection(saved); err != nil {
			t.Errorf("SetActiveConnection: %v", err)
			break
		}
	}
	close(stop)
	wg.Wait()
}

func TestClose(t *testing.T) {
	server := testServer(t)
	svc, saved := testService(t, server)
	if err := svc.SetActiveConnection(saved); err != nil {
		t.Fatal(err)
	}

	Close(svc)
	Close(svc) // must be safe to repeat

	if _, err := svc.ListDatabase(); err == nil {
		t.Error("ListDatabase succeeded after Close")
	}
}

func TestPasswordWithReservedCharacters(t *testing.T) {
	server := testServer(t)
	admin(t, server, `DROP ROLE IF EXISTS puresql_special`)
	admin(t, server, `CREATE ROLE puresql_special LOGIN PASSWORD 'p@ss:w/rd?#%'`)
	t.Cleanup(func() { admin(t, server, `DROP ROLE puresql_special`) })
	// With no database in the DSN, PostgreSQL uses the one named after the user.
	admin(t, server, `DROP DATABASE IF EXISTS puresql_special`)
	admin(t, server, `CREATE DATABASE puresql_special OWNER puresql_special`)
	t.Cleanup(func() { admin(t, server, `DROP DATABASE puresql_special`) })

	special := server
	special.Username = "puresql_special"
	special.Password = "p@ss:w/rd?#%"

	if err := TestConnection(context.Background(), special); err != nil {
		t.Errorf("connect: %v", err)
	}
}
