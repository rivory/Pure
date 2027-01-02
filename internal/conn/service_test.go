package conn

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// keychain is an in-memory store that says it persists, like the system
// keychain does. (secrets.NewMemory says it does not, like a computer without
// a keychain.)
type keychain struct{ secrets.Store }

func (keychain) Persistent() bool { return true }

func newKeychain() secrets.Store { return keychain{secrets.NewMemory()} }

// bg is the context of calls that need none.
var bg = context.Background()

// creds are the credentials of a connection without a tunnel.
func creds(password string) model.Credentials { return model.Credentials{Password: password} }

// newService returns a service on a temporary store and an in-memory secrets
// store.
func newService(t *testing.T) (*Service, secrets.Store) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	sec := newKeychain()
	return New(st, sec), sec
}

// testService returns a service holding server as a saved connection, along
// with that connection as the frontend sees it (no password).
func testService(t *testing.T, server model.Connection) (*Service, model.Connection) {
	t.Helper()
	svc, _ := newService(t)
	return svc, save(t, svc, server)
}

// save adds the connection to the service's storage the way AddConnection
// does, but without testing it, and returns it as the frontend sees it.
func save(t *testing.T, svc *Service, conn model.Connection) model.Connection {
	t.Helper()
	conn.Uuid = uuid.New()
	conn.SavePassword = true
	if conn.Type == "" {
		conn.Type = model.Postgres
	}
	if err := svc.secrets.Set(conn.Uuid.String(), conn.Password); err != nil {
		t.Fatal(err)
	}
	if err := svc.store.SaveConnection(bg, toStore(conn)); err != nil {
		t.Fatal(err)
	}
	conn.Password = ""
	return conn
}

// Active returns the settings of the active connection, password included.
func (c *Service) Active() (model.Connection, error) {
	c.mu.RLock()
	defer c.mu.RUnlock()

	if c.active == nil {
		return model.Connection{}, errors.New("no active connection")
	}
	return *c.active, nil
}

// ping reaches the server through the pool of the active connection, the way
// the schema and query services do.
func ping(svc *Service) error {
	ctx := context.Background()
	c, err := svc.Active()
	if err != nil {
		return err
	}

	return svc.WithPool(ctx, c, c.EffectiveDatabase(), func(pool *pgxpool.Pool) error {
		var n int
		return pool.QueryRow(ctx, "SELECT count(*) FROM pg_database").Scan(&n)
	})
}

// Stands in for a server restart, an idle timeout or a laptop waking from sleep.
func TestRecoversAfterServerDropsConnections(t *testing.T) {
	admin := pgtest.Server(t)
	server := pgtest.Role(t, admin) // so that only its sessions are ended
	svc, saved := testService(t, server)
	if err := svc.SetActive(bg, saved); err != nil {
		t.Fatal(err)
	}
	if err := ping(svc); err != nil {
		t.Fatalf("before drop: %v", err)
	}

	pgtest.TerminateBackends(t, admin, server.Username)
	// pgxpool pings a connection before reuse once it has been idle for a second.
	time.Sleep(1500 * time.Millisecond)

	for i := range 3 {
		if err := ping(svc); err != nil {
			t.Errorf("call %d after drop: %v", i+1, err)
		}
	}
}

func TestFailedSwitchKeepsPreviousConnection(t *testing.T) {
	server := pgtest.Server(t)
	svc, saved := testService(t, server)
	if err := svc.SetActive(bg, saved); err != nil {
		t.Fatal(err)
	}

	broken := server
	broken.Password = "wrong-password"
	if err := svc.SetActive(bg, save(t, svc, broken)); err == nil {
		t.Fatal("switching with a wrong password succeeded")
	}

	if err := ping(svc); err != nil {
		t.Errorf("previous connection unusable: %v", err)
	}
}

// A switch must not fail requests that started on the previous connection.
func TestSwitchingDuringRequests(t *testing.T) {
	server := pgtest.Server(t)
	svc, saved := testService(t, server)
	if err := svc.SetActive(bg, saved); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { svc.Close() })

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
				if err := ping(svc); err != nil {
					t.Errorf("ping: %v", err)
					return
				}
			}
		}()
	}
	for range 20 {
		if err := svc.SetActive(bg, saved); err != nil {
			t.Errorf("SetActiveConnection: %v", err)
			break
		}
	}
	close(stop)
	wg.Wait()
}

func TestClose(t *testing.T) {
	server := pgtest.Server(t)
	svc, saved := testService(t, server)
	if err := svc.SetActive(bg, saved); err != nil {
		t.Fatal(err)
	}

	svc.Close()
	svc.Close() // must be safe to repeat

	if err := ping(svc); err == nil {
		t.Error("the pool was usable after Close")
	}
}
