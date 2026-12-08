package store

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func openTemp(t *testing.T) *Store {
	t.Helper()

	s, err := Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })

	return s
}

func version(t *testing.T, db *sql.DB) int {
	t.Helper()

	v, err := schemaVersion(context.Background(), db)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestMigrateFreshDatabase(t *testing.T) {
	s := openTemp(t)

	if got, want := version(t, s.db), len(migrationSteps); got != want {
		t.Fatalf("user_version = %d, want %d", got, want)
	}

	for _, table := range []string{"connections", "settings", "query_history", "saved_queries"} {
		var n int
		err := s.db.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?", table).Scan(&n)
		if err != nil || n != 1 {
			t.Errorf("table %s: count = %d, err = %v", table, n, err)
		}
	}
}

func TestPragmasApplied(t *testing.T) {
	s := openTemp(t)

	for pragma, want := range map[string]string{
		"foreign_keys": "1",
		"journal_mode": "wal",
		"busy_timeout": "5000",
	} {
		var got string
		if err := s.db.QueryRow("PRAGMA " + pragma).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if got != want {
			t.Errorf("PRAGMA %s = %q, want %q", pragma, got, want)
		}
	}
}

func TestOpenTwiceIsNoop(t *testing.T) {
	path := filepath.Join(t.TempDir(), "test.db")
	ctx := context.Background()

	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SaveConnection(ctx, Connection{ID: "a", Name: "first"}); err != nil {
		t.Fatal(err)
	}
	s.Close()

	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	if got, want := version(t, s.db), len(migrationSteps); got != want {
		t.Fatalf("user_version = %d, want %d", got, want)
	}
	conns, err := s.ListConnections(ctx)
	if err != nil || len(conns) != 1 || conns[0].Name != "first" {
		t.Fatalf("data lost on reopen: %v, %v", conns, err)
	}
}

func TestOpenRefusesNewerDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "test.db")

	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("PRAGMA user_version = 9999"); err != nil {
		t.Fatal(err)
	}
	s.Close()

	if _, err := Open(path); !errors.Is(err, ErrSchemaTooNew) {
		t.Fatalf("err = %v, want ErrSchemaTooNew", err)
	}
}

func TestMigrationStepsAreTransactional(t *testing.T) {
	db, err := sql.Open("sqlite", dsn(filepath.Join(t.TempDir(), "t.db")))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	steps := []string{
		"CREATE TABLE a (x INTEGER)",
		"CREATE TABLE b (x INTEGER); CREATE TABLE a (x INTEGER)", // fails halfway
	}
	if err := migrate(context.Background(), db, steps); err == nil {
		t.Fatal("expected error from broken step")
	}

	if got := version(t, db); got != 1 {
		t.Errorf("user_version = %d, want 1 (failed step must not bump it)", got)
	}
	var n int
	if err := db.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE name = 'b'").Scan(&n); err != nil || n != 0 {
		t.Errorf("partial step left table b behind: n = %d, err = %v", n, err)
	}
}

func TestConnectionCRUD(t *testing.T) {
	s := openTemp(t)
	ctx := context.Background()

	if conns, err := s.ListConnections(ctx); err != nil || len(conns) != 0 {
		t.Fatalf("empty list = %v, %v", conns, err)
	}

	in := Connection{ID: "id-1", Name: "local", Type: "postgres", Host: "localhost", Port: 5432, Username: "me"}
	if err := s.SaveConnection(ctx, in); err != nil {
		t.Fatal(err)
	}

	conns, err := s.ListConnections(ctx)
	if err != nil || len(conns) != 1 {
		t.Fatalf("list = %v, %v", conns, err)
	}
	got := conns[0]
	if got.ID != in.ID || got.Name != in.Name || got.Type != in.Type || got.Host != in.Host ||
		got.Port != in.Port || got.Username != in.Username {
		t.Errorf("got %+v, want %+v", got, in)
	}
	if got.CreatedAt.IsZero() || got.UpdatedAt.IsZero() {
		t.Errorf("timestamps not set: %+v", got)
	}
	if d := time.Since(got.CreatedAt); d < 0 || d > time.Minute {
		t.Errorf("CreatedAt = %v, not recent", got.CreatedAt)
	}

	in.Name, in.Host = "renamed", "db.example.com"
	if err := s.SaveConnection(ctx, in); err != nil {
		t.Fatal(err)
	}
	conns, _ = s.ListConnections(ctx)
	if len(conns) != 1 || conns[0].Name != "renamed" || conns[0].Host != "db.example.com" {
		t.Fatalf("after update: %+v", conns)
	}
	if !conns[0].CreatedAt.Equal(got.CreatedAt) {
		t.Errorf("CreatedAt changed on update: %v -> %v", got.CreatedAt, conns[0].CreatedAt)
	}
	if conns[0].UpdatedAt.Before(got.UpdatedAt) {
		t.Errorf("UpdatedAt went backwards: %v -> %v", got.UpdatedAt, conns[0].UpdatedAt)
	}

	if err := s.DeleteConnection(ctx, "id-1"); err != nil {
		t.Fatal(err)
	}
	if conns, _ := s.ListConnections(ctx); len(conns) != 0 {
		t.Fatalf("after delete: %+v", conns)
	}
	if err := s.DeleteConnection(ctx, "id-1"); err != nil {
		t.Fatalf("deleting a missing connection: %v", err)
	}
}

func TestSaveConnectionRequiresID(t *testing.T) {
	s := openTemp(t)

	if err := s.SaveConnection(context.Background(), Connection{Name: "x"}); err == nil {
		t.Fatal("expected error for empty id")
	}
}

func TestSeqOrderingAndKeptOnUpdate(t *testing.T) {
	s := openTemp(t)
	ctx := context.Background()

	for _, id := range []string{"c", "a", "b"} {
		if err := s.SaveConnection(ctx, Connection{ID: id, Name: id}); err != nil {
			t.Fatal(err)
		}
	}
	// Updating the first must not move it.
	if err := s.SaveConnection(ctx, Connection{ID: "c", Name: "c2"}); err != nil {
		t.Fatal(err)
	}

	assertOrder := func(want ...string) {
		t.Helper()
		conns, err := s.ListConnections(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, c := range conns {
			got = append(got, c.ID)
		}
		if strings.Join(got, ",") != strings.Join(want, ",") {
			t.Fatalf("order = %v, want %v", got, want)
		}
	}
	assertOrder("c", "a", "b")

	// Deleting from the middle and adding again goes last, never reuses a seq.
	if err := s.DeleteConnection(ctx, "a"); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveConnection(ctx, Connection{ID: "d"}); err != nil {
		t.Fatal(err)
	}
	assertOrder("c", "b", "d")
}

func TestOriginCheckConstraint(t *testing.T) {
	s := openTemp(t)

	for _, table := range []string{"query_history", "saved_queries"} {
		for _, origin := range []string{"user", "ai"} {
			if _, err := s.db.Exec("INSERT INTO "+table+" (sql, origin) VALUES ('select 1', ?)", origin); err != nil {
				t.Errorf("%s: origin %q rejected: %v", table, origin, err)
			}
		}
		if _, err := s.db.Exec("INSERT INTO " + table + " (sql) VALUES ('select 1')"); err != nil {
			t.Errorf("%s: default origin rejected: %v", table, err)
		}
		if _, err := s.db.Exec("INSERT INTO "+table+" (sql, origin) VALUES ('select 1', ?)", "robot"); err == nil {
			t.Errorf("%s: origin 'robot' accepted", table)
		}
	}
}

func TestDeleteConnectionKeepsHistory(t *testing.T) {
	s := openTemp(t)
	ctx := context.Background()

	if err := s.SaveConnection(ctx, Connection{ID: "a"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("INSERT INTO query_history (connection_id, sql) VALUES ('a', 'select 1')"); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteConnection(ctx, "a"); err != nil {
		t.Fatal(err)
	}

	var connID sql.NullString
	if err := s.db.QueryRow("SELECT connection_id FROM query_history").Scan(&connID); err != nil {
		t.Fatal(err)
	}
	if connID.Valid {
		t.Errorf("connection_id = %q, want NULL", connID.String)
	}
}

func TestForeignKeysEnforced(t *testing.T) {
	s := openTemp(t)

	if _, err := s.db.Exec("INSERT INTO query_history (connection_id, sql) VALUES ('missing', 'select 1')"); err == nil {
		t.Fatal("history row for a missing connection accepted")
	}
}
