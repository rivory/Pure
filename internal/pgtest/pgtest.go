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
	"strings"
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

// Shadow puts a trojan in the schema public of a database for every operator
// and function the application calls in its own SQL, for each of a list of
// types and of those given: overloads that raise an exception. One that matches
// the arguments better than what pg_catalog has is what PostgreSQL runs, so SQL
// that leaves the choice open fails (the class of CVE-2018-1058). They return
// bytea, so that most of it already fails before it reads a row.
func Shadow(t testing.TB, server model.Connection, database string, types ...string) {
	t.Helper()
	all := append([]string{
		"bool", `"char"`, "int2", "int4", "int8", "oid", "name", "text", "varchar", "bpchar", "regclass", "regtype",
		"oidvector", "int2[]", "oid[]", "text[]",
	}, types...)
	AdminIn(t, server, database, `
		DO $do$
		DECLARE
			a text; b text; n text;
			body text := $$LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''shadowed by public''; END'$$;
		BEGIN
			PERFORM set_config('search_path', 'pg_catalog, public', true);
			FOREACH a IN ARRAY string_to_array('`+strings.Join(all, ";")+`', ';') LOOP
				FOREACH n IN ARRAY ARRAY['unnest', 'cardinality', 'array_agg', 'quote_ident', 'pg_partition_tree',
				                         'pg_partition_ancestors', 'row_security_active', 'pg_get_indexdef',
				                         'pg_get_viewdef', 'pg_get_constraintdef', 'count'] LOOP
					EXECUTE format('CREATE FUNCTION public.%I(%s) RETURNS bytea %s', n, a, body);
				END LOOP;
				FOREACH b IN ARRAY string_to_array('`+strings.Join(all, ";")+`', ';') LOOP
					EXECUTE format('CREATE FUNCTION public.trojan(%s, %s) RETURNS bytea %s', a, b, body);
					FOREACH n IN ARRAY ARRAY['=', '<>', '<', '>', '<=', '>=', '||', '~', '!~', '@>', '+', '-'] LOOP
						EXECUTE format('CREATE OPERATOR public.%s (LEFTARG = %s, RIGHTARG = %s, FUNCTION = public.trojan)', n, a, b);
					END LOOP;
					-- None of these has another type second.
					CONTINUE WHEN b NOT IN ('bool', 'int2', 'int4', 'oid', 'name', 'text', 'varchar');
					FOREACH n IN ARRAY ARRAY['format_type', 'pg_get_expr', 'pg_get_viewdef', 'generate_series',
					                         'has_schema_privilege', 'has_table_privilege', 'has_database_privilege'] LOOP
						EXECUTE format('CREATE FUNCTION public.%I(%s, %s) RETURNS bytea %s', n, a, b, body);
					END LOOP;
				END LOOP;
			END LOOP;
		END $do$`)
}
