package schema

import "github.com/jackc/pgx/v5"

// readTx begins a transaction that reads the catalog: read only, all of it at
// one moment, and with nothing but pg_catalog in the search_path.
//
// The path matters for more than speed. PostgreSQL takes the overload of a
// function or operator that fits the arguments best, from any schema of the
// path. cardinality(anyarray) is in pg_catalog, so a role that may create in
// public can add a cardinality(smallint[]) there, which fits better, and have it
// run as whoever opens the database (the class of CVE-2018-1058). A read-only
// transaction does not stop what such a function does outside the tables.
//
// As in the output of pg_dump, what the server writes out as SQL then has its
// schema on every name: types, defaults, views and keys.
var readTx = pgx.TxOptions{
	// One round trip for both.
	BeginQuery: "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL search_path = pg_catalog, pg_temp",
}
