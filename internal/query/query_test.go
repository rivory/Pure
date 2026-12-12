package query

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"pureSQL/internal/conn"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"

	"github.com/jackc/pgx/v5"
)

// The tests that need PostgreSQL are skipped without PURESQL_TEST_PORT, see
// pgtest.

var bg = context.Background()

func newStore(t *testing.T) *store.Store {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	return st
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

func TestQueryRunsInTheConnectionsDatabase(t *testing.T) {
	server := pgtest.Server(t)
	other := pgtest.CreateDatabase(t, server, "query")
	pgtest.AdminIn(t, server, other, `CREATE TABLE items (id int PRIMARY KEY, label text)`)
	pgtest.AdminIn(t, server, other, `INSERT INTO items VALUES (1, 'a'), (2, 'b')`)

	svc := conn.New(newStore(t), secrets.NewMemory())
	t.Cleanup(svc.Close)
	inOther := server
	inOther.Database = other
	savedOther := add(t, svc, inOther)
	savedDefault := add(t, svc, server)
	q := New(svc)

	res, err := q.Query(bg, savedOther.Uuid.String(), "SELECT id, label FROM items ORDER BY id")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Rows) != 2 || len(res.Columns) != 2 || res.Columns[1] != "label" || res.Rows[1][1] != "b" {
		t.Errorf("result = %+v", res)
	}

	for c, want := range map[string]string{savedOther.Uuid.String(): other, savedDefault.Uuid.String(): "postgres"} {
		res, err := q.Query(bg, c, "SELECT current_database()")
		if err != nil || len(res.Rows) != 1 || res.Rows[0][0] != want {
			t.Errorf("current_database = %+v, %v, want %q", res, err, want)
		}
	}

	if _, err := q.Query(bg, savedOther.Uuid.String(), "SELECT * FROM no_such_table"); err == nil {
		t.Error("a failing query succeeded")
	}
	// A failed query leaves the pool usable.
	if _, err := q.Query(bg, savedOther.Uuid.String(), "SELECT 1"); err != nil {
		t.Errorf("after a failed query: %v", err)
	}
}

// Needs a read-only look at an existing database, so it only runs if the
// server has one named shopping_db.
func TestQueryAgainstExistingDatabase(t *testing.T) {
	server := pgtest.Server(t)
	var n int
	c, err := pgx.Connect(bg, server.GetDSN())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(bg)
	if err := c.QueryRow(bg, `SELECT count(*) FROM pg_database WHERE datname = 'shopping_db'`).Scan(&n); err != nil || n == 0 {
		t.Skip("no shopping_db on this server")
	}

	svc := conn.New(newStore(t), secrets.NewMemory())
	t.Cleanup(svc.Close)
	shop := server
	shop.Database = "shopping_db"
	saved := add(t, svc, shop)

	res, err := New(svc).Query(bg, saved.Uuid.String(), "SELECT current_database()")
	if err != nil || res.Rows[0][0] != "shopping_db" {
		t.Errorf("= %+v, %v", res, err)
	}
}

func TestQueryCancelledContext(t *testing.T) {
	server := pgtest.Server(t)
	svc := conn.New(newStore(t), secrets.NewMemory())
	t.Cleanup(svc.Close)
	saved := add(t, svc, server)

	ctx, cancel := context.WithCancel(bg)
	cancel()
	if _, err := New(svc).Query(ctx, saved.Uuid.String(), "SELECT 1"); !errors.Is(err, context.Canceled) {
		t.Errorf("err = %v, want context.Canceled", err)
	}
}

func TestQueryWithoutPasswordOrConnection(t *testing.T) {
	st := newStore(t)
	svc := conn.New(st, secrets.NewMemory())
	t.Cleanup(svc.Close)
	// A connection without a secret, as after a restart without a keyring.
	const id = "0b6f3a4e-8f7e-4d6f-9d47-5f1f4b8f0c11"
	if err := st.SaveConnection(bg, store.Connection{ID: id, Name: "c", Type: "postgres", Host: "127.0.0.1", Port: 1, Username: "u"}); err != nil {
		t.Fatal(err)
	}
	q := New(svc)

	if _, err := q.Query(bg, id, "SELECT 1"); !errors.Is(err, model.ErrPasswordRequired) {
		t.Errorf("err = %v, want ErrPasswordRequired", err)
	}
	if _, err := q.Query(bg, "not-a-connection", "SELECT 1"); !errors.Is(err, model.ErrConnectionNotFound) {
		t.Errorf("err = %v, want ErrConnectionNotFound", err)
	}
}

func TestQueryOnUnavailableService(t *testing.T) {
	cause := errors.New("disk is full")

	_, err := New(conn.Unavailable(cause)).Query(bg, "x", "SELECT 1")
	if !errors.Is(err, model.ErrUnavailable) || !errors.Is(err, cause) {
		t.Errorf("err = %v, want ErrUnavailable wrapping the cause", err)
	}
}
