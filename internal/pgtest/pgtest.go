// Package pgtest holds what the tests that need a PostgreSQL server share.
//
// These tests need a disposable PostgreSQL server and are skipped without one.
// They create databases and roles with a unique name and terminate backends,
// so never point them at real data:
//
//	PURESQL_TEST_PORT=5432 PURESQL_TEST_PASSWORD=postgres go test ./...
//
// PURESQL_TEST_HOST and PURESQL_TEST_USER default to 127.0.0.1 and postgres.
package pgtest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"os"
	"strconv"
	"testing"

	"pureSQL/internal/model"

	"github.com/jackc/pgx/v5"
)

// Server returns the settings of the test server, without a database, or skips
// the test when PURESQL_TEST_PORT is not set.
func Server(t testing.TB) model.Connection {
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

// Admin runs a statement on a separate connection, outside the service under
// test.
func Admin(t testing.TB, server model.Connection, sql string) {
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

// AdminIn runs a statement in another database of the server.
func AdminIn(t testing.TB, server model.Connection, database, sql string) {
	t.Helper()
	server.Database = database
	Admin(t, server, sql)
}

// UniqueName returns an identifier that is safe to use unquoted.
func UniqueName(prefix string) string {
	b := make([]byte, 6)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return "puresql_t_" + prefix + "_" + hex.EncodeToString(b)
}

// CreateDatabase creates a database with a unique name, and drops it when the
// test ends. Pools of the test are closed by then, and FORCE covers the rest.
func CreateDatabase(t testing.TB, server model.Connection, prefix string) string {
	t.Helper()
	name := UniqueName(prefix)
	Admin(t, server, `CREATE DATABASE `+name)
	t.Cleanup(func() { Admin(t, server, `DROP DATABASE IF EXISTS `+name+` WITH (FORCE)`) })

	return name
}

// Role creates a login role with a unique name, dropped when the test ends,
// and returns the server settings with that role. A test that terminates
// backends uses one, and terminates only the backends of that role, because
// packages are tested in parallel against the same server.
func Role(t testing.TB, server model.Connection) model.Connection {
	t.Helper()
	name := UniqueName("role")
	const password = "puresql-test-role"
	admin := server
	Admin(t, admin, `CREATE ROLE `+name+` LOGIN PASSWORD '`+password+`'`)
	t.Cleanup(func() { Admin(t, admin, `DROP ROLE IF EXISTS `+name) })

	server.Username = name
	server.Password = password

	return server
}

// TerminateBackends ends every session of a role, using the settings of
// server, which must be able to do that.
func TerminateBackends(t testing.TB, server model.Connection, role string) {
	t.Helper()
	Admin(t, server, `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '`+role+`'`)
}
