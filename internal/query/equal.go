package query

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// pgEqual is the = of pg_catalog, and no other.
//
// What the application writes itself runs on the session of the tab, with the
// search_path of the user, which is not its to change. There a bare = on two
// varchar is not safe: pg_catalog has none for varchar, only one for text, so a
// role that may create in public can add one that fits better and have it run as
// the user (the class of CVE-2018-1058). Only a function or operator that fits
// the types exactly in pg_catalog cannot be taken over, as long as the path does
// not put another schema before it; everything else names its schema.
const pgEqual = "OPERATOR(pg_catalog.=)"

// equalOf is the operator that compares a column of the primary key, as SQL.
// typeName is the type of the column as the driver knows it, "" when it does not:
// an enum, or a type of an extension (citext), whose = is in a schema of its own.
// The index of the key has the right one.
func equalOf(ctx context.Context, c *pgx.Conn, table uint32, attnum int16, typeName string) (string, error) {
	if typeName != "" {
		return pgEqual, nil
	}
	var op string
	// 3 is the strategy number of equality in a btree, which a primary key is.
	err := c.QueryRow(ctx, `
		select 'OPERATOR(' || pg_catalog.quote_ident(n.nspname) || '.' || o.oprname::pg_catalog.text || ')'
		from pg_catalog.pg_index i
		cross join pg_catalog.generate_series(0, i.indnkeyatts - 1) k(n)
		join pg_catalog.pg_opclass oc on oc.oid = i.indclass[k.n]
		join pg_catalog.pg_amop ao on ao.amopfamily = oc.opcfamily and ao.amopstrategy = 3
		     and ao.amoplefttype = oc.opcintype and ao.amoprighttype = oc.opcintype
		join pg_catalog.pg_operator o on o.oid = ao.amopopr
		join pg_catalog.pg_namespace n on n.oid = o.oprnamespace
		where i.indrelid = $1 and i.indisprimary and i.indkey[k.n] = $2`, table, attnum).Scan(&op)
	if err == pgx.ErrNoRows {
		return pgEqual, nil
	}
	return op, err
}
