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

	if got, want := version(t, s.db), len(migrations); got != want {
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

	if got, want := version(t, s.db), len(migrations); got != want {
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

	in := Connection{ID: "id-1", Name: "local", Type: "postgres", Host: "localhost", Port: 5432, Username: "me",
		Database: "shopping_db", SSLMode: "verify-full", SSLRootCert: "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n"}
	if err := s.SaveConnection(ctx, in); err != nil {
		t.Fatal(err)
	}

	conns, err := s.ListConnections(ctx)
	if err != nil || len(conns) != 1 {
		t.Fatalf("list = %v, %v", conns, err)
	}
	got := conns[0]
	if got.ID != in.ID || got.Name != in.Name || got.Type != in.Type || got.Host != in.Host ||
		got.Port != in.Port || got.Username != in.Username || got.Database != in.Database || got.SSLMode != in.SSLMode || got.SSLRootCert != in.SSLRootCert {
		t.Errorf("got %+v, want %+v", got, in)
	}
	if got.CreatedAt.IsZero() || got.UpdatedAt.IsZero() {
		t.Errorf("timestamps not set: %+v", got)
	}
	if d := time.Since(got.CreatedAt); d < 0 || d > time.Minute {
		t.Errorf("CreatedAt = %v, not recent", got.CreatedAt)
	}

	in.Name, in.Host, in.Database, in.SSLMode, in.SSLRootCert = "renamed", "db.example.com", "", "disable", ""
	if err := s.SaveConnection(ctx, in); err != nil {
		t.Fatal(err)
	}
	conns, _ = s.ListConnections(ctx)
	if len(conns) != 1 || conns[0].Name != "renamed" || conns[0].Host != "db.example.com" ||
		conns[0].Database != "" || conns[0].SSLMode != "disable" || conns[0].SSLRootCert != "" {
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

// A database written by the first version of the application keeps its rows
// when it is migrated, and the new columns start empty (the defaults).
func TestMigrateVersion1To2KeepsRows(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	ctx := context.Background()

	old, err := sql.Open("sqlite", dsn(path))
	if err != nil {
		t.Fatal(err)
	}
	if err := migrate(ctx, old, migrations[:1]); err != nil {
		t.Fatal(err)
	}
	if got := version(t, old); got != 1 {
		t.Fatalf("user_version = %d, want 1", got)
	}
	_, err = old.Exec(`INSERT INTO connections (id, seq, name, type, host, port, username, created_at, updated_at)
		VALUES ('a', 1, 'first', 'postgres', 'db.example.com', 5432, 'alice', '2025-01-01T00:00:00Z', '2025-01-02T00:00:00Z'),
		       ('b', 2, 'second', 'postgres', 'localhost', 5433, 'bob', '2025-02-01T00:00:00Z', '2025-02-02T00:00:00Z')`)
	if err != nil {
		t.Fatal(err)
	}
	old.Close()

	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	if got, want := version(t, s.db), len(migrations); got != want || want < 2 {
		t.Fatalf("user_version = %d, want %d (at least 2)", got, want)
	}
	conns, err := s.ListConnections(ctx)
	if err != nil || len(conns) != 2 {
		t.Fatalf("list = %+v, %v", conns, err)
	}
	for i, want := range []Connection{
		{ID: "a", Name: "first", Host: "db.example.com", Port: 5432, Username: "alice"},
		{ID: "b", Name: "second", Host: "localhost", Port: 5433, Username: "bob"},
	} {
		got := conns[i]
		if got.ID != want.ID || got.Name != want.Name || got.Host != want.Host || got.Port != want.Port ||
			got.Username != want.Username || got.Type != "postgres" {
			t.Errorf("row %d = %+v, want %+v", i, got, want)
		}
		if got.Database != "" || got.SSLMode != "" || got.SSLRootCert != "" {
			t.Errorf("row %d: database %q, ssl mode %q, root cert %q, want all empty", i, got.Database, got.SSLMode, got.SSLRootCert)
		}
	}
	if conns[0].CreatedAt.Year() != 2025 {
		t.Errorf("CreatedAt = %v, want kept", conns[0].CreatedAt)
	}

	// The migrated rows can be updated with the new fields.
	conns[0].Database, conns[0].SSLMode = "shop", "prefer"
	if err := s.SaveConnection(ctx, conns[0]); err != nil {
		t.Fatal(err)
	}
	after, _ := s.ListConnections(ctx)
	if after[0].Database != "shop" || after[0].SSLMode != "prefer" || after[1].Database != "" {
		t.Errorf("after update: %+v", after)
	}
}

func TestMigration0002AddsColumnsWithEmptyDefaults(t *testing.T) {
	s := openTemp(t)

	// Inserting without the new columns must give empty strings, not NULL.
	if _, err := s.db.Exec(`INSERT INTO connections (id, seq, name, type, host, port, username, created_at, updated_at)
		VALUES ('x', 1, 'n', 'postgres', 'h', 1, 'u', '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	var database, mode string
	if err := s.db.QueryRow("SELECT database, ssl_mode FROM connections WHERE id = 'x'").Scan(&database, &mode); err != nil {
		t.Fatal(err)
	}
	if database != "" || mode != "" {
		t.Errorf("defaults = %q, %q, want empty", database, mode)
	}
}

// A connection saved before the column existed has its password in the
// keychain, so it migrates to "saved". A new one keeps what it is given.
func TestMigration0004SavePassword(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	ctx := context.Background()

	old, err := sql.Open("sqlite", dsn(path))
	if err != nil {
		t.Fatal(err)
	}
	if err := migrate(ctx, old, migrations[:3]); err != nil {
		t.Fatal(err)
	}
	_, err = old.Exec(`INSERT INTO connections (id, seq, name, type, host, port, username, created_at, updated_at)
		VALUES ('a', 1, 'first', 'postgres', 'localhost', 5432, 'alice', '2025-01-01T00:00:00Z', '2025-01-02T00:00:00Z')`)
	if err != nil {
		t.Fatal(err)
	}
	old.Close()

	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if got, want := version(t, s.db), len(migrations); got != want || want < 4 {
		t.Fatalf("user_version = %d, want %d (at least 4)", got, want)
	}

	conns, _ := s.ListConnections(ctx)
	if len(conns) != 1 || !conns[0].SavePassword {
		t.Fatalf("migrated row = %+v, want SavePassword", conns)
	}

	conns[0].SavePassword = false
	if err := s.SaveConnection(ctx, conns[0]); err != nil {
		t.Fatal(err)
	}
	if after, _ := s.ListConnections(ctx); after[0].SavePassword {
		t.Error("SavePassword was not saved as false")
	}
}

func TestTheTunnelIsSavedAndUpdated(t *testing.T) {
	s := openTemp(t)
	ctx := context.Background()
	c := Connection{ID: "a", Name: "n", Type: "postgres", Host: "db", Port: 5432, Username: "u"}
	save := func() Connection {
		t.Helper()
		if err := s.SaveConnection(ctx, c); err != nil {
			t.Fatal(err)
		}
		got, err := s.ListConnections(ctx)
		if err != nil || len(got) != 1 {
			t.Fatalf("list = %v, %v", got, err)
		}
		return got[0]
	}

	if got := save(); got.SSH != (SSH{}) {
		t.Errorf("SSH = %+v, want none", got.SSH)
	}
	c.SSH = SSH{Enabled: true, Host: "bastion", Port: 2222, User: "me", Auth: "key", KeyPath: "~/.ssh/id"}
	if got := save(); got.SSH != c.SSH {
		t.Errorf("SSH = %+v, want %+v", got.SSH, c.SSH)
	}
}
