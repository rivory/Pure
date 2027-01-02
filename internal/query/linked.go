package query

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Deleting a row can delete or change rows of other tables, through a foreign
// key with ON DELETE CASCADE, SET NULL or SET DEFAULT. The review says which.

const (
	// linkedTimeout is how long all of it may take.
	linkedTimeout = 5 * time.Second
	// catalogTimeout is how long the server may look for the foreign keys.
	catalogTimeout = "3s"
	// countTimeout is the same for the rows of one of them, and countBudget the
	// time after which no other count is started.
	countTimeout = "300ms"
	countBudget  = time.Second
	// maxLinked is where counting stops.
	maxLinked = 1000
)

// What a delete does to the rows linked to it.
const (
	LinkedDelete = "delete"
	LinkedClear  = "clear" // SET NULL or SET DEFAULT
)

// LinkedTable is a table that the deletes of a change set change as well.
type LinkedTable struct {
	Table  string `json:"table"`
	Action string `json:"action"`
	// Rows is how many rows link to those deleted, when that is known. More says
	// that there are more than Rows.
	Rows *int `json:"rows,omitempty"`
	More bool `json:"more,omitempty"`
}

// foreignKey is one that acts on a delete.
type foreignKey struct {
	table  string
	action string
	// countable: it links to a table of the change set itself, and the role sees
	// all rows of the table it is on.
	countable bool
	// loops: it is on a table of the change set.
	loops       bool
	partitioned bool
	columns     []string // quoted, as are those they refer to
	refers      []string
	// equal compares them, as the foreign key does: refers, operator, columns.
	equal []string
}

// Review is Preview, with the tables that the deletes change as well. That they
// could not be read is no error: the review says so.
func (s *Session) Review(ctx context.Context, set ChangeSet) (*Review, error) {
	plans, err := s.plan(set, nil)
	if err != nil {
		return nil, err
	}
	out := review(plans)
	deletes := slices.DeleteFunc(plans, func(p planned) bool { return p.Kind != ChangeDelete })
	if len(deletes) == 0 {
		return out, nil
	}
	if out.Linked, err = s.linked(ctx, deletes); err != nil {
		slog.Warn("review: linked rows not checked", "err", err)
		out.LinkedUnknown = true
	}
	return out, nil
}

func (s *Session) linked(ctx context.Context, deletes []planned) ([]LinkedTable, error) {
	ctx, cancel := context.WithTimeout(ctx, linkedTimeout)
	defer cancel()
	ctx, done, err := s.start(ctx)
	if err != nil {
		return nil, err
	}
	defer done()

	// An error here would break the user's transaction.
	if s.cs.Conn.PgConn().TxStatus() != 'I' {
		return nil, invalid(msgOpenTx)
	}
	out, err := s.readLinked(ctx, deletes)
	if !s.cs.Conn.IsClosed() && s.cs.Conn.PgConn().TxStatus() != 'I' {
		rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), rollbackTimeout)
		defer cancel()
		if _, rerr := s.cs.Conn.Exec(rctx, "ROLLBACK"); rerr != nil {
			_ = s.cs.Conn.Close(rctx)
		}
	}
	if err != nil && s.cs.Conn.IsClosed() {
		return nil, s.readFailed(err)
	}
	return out, err
}

// readLinked leaves its transaction open.
func (s *Session) readLinked(ctx context.Context, deletes []planned) ([]LinkedTable, error) {
	for _, sql := range []string{"BEGIN READ ONLY", "SET LOCAL statement_timeout = '" + catalogTimeout + "'"} {
		if _, err := s.cs.Conn.Exec(ctx, sql); err != nil {
			return nil, err
		}
	}
	var tables []uint32
	for _, p := range deletes {
		for _, c := range p.columns {
			if c.TableOID != 0 && !slices.Contains(tables, c.TableOID) {
				tables = append(tables, c.TableOID)
			}
		}
	}
	keys, err := readForeignKeys(ctx, s.cs.Conn, tables)
	if err != nil {
		return nil, err
	}

	// A count is of the rows linked to those deleted by hand. It would be too low
	// where a cascade comes back to their table, or reaches a table twice.
	counting := len(tables) == 1 && !slices.ContainsFunc(keys, func(k foreignKey) bool { return k.loops })
	if counting {
		_, err := s.cs.Conn.Exec(ctx, "SET LOCAL statement_timeout = '"+countTimeout+"'")
		counting = err == nil
	}
	started := time.Now()
	out := []LinkedTable{}
	for i, k := range keys {
		same := func(o foreignKey) bool { return o.table == k.table && o.action == k.action }
		if slices.ContainsFunc(keys[:i], same) {
			continue
		}
		t := LinkedTable{Table: k.table, Action: k.action}
		once := !slices.ContainsFunc(keys[i+1:], same)
		if counting && once && k.countable && time.Since(started) < countBudget {
			n, err := countLinked(ctx, s.cs.Conn, k, deletes)
			if err != nil {
				// It ended the transaction, and the names are what matters.
				counting = false
			} else {
				t.More = n > maxLinked
				n = min(n, maxLinked)
				t.Rows = &n
			}
		}
		out = append(out, t)
	}
	return out, nil
}

// readForeignKeys reads the foreign keys that act when rows of these tables are
// deleted, and those that act on what is deleted by them in turn.
//
// A foreign key of a partitioned table is in the catalog once more for each
// partition, with conparentid set. Only the one that was declared is taken; it is
// found from a partition through the tables above it.
//
// It runs with the search_path of the user, see pgEqual: two values of different
// types, or a function that takes any type, need their schema or a cast here.
func readForeignKeys(ctx context.Context, c *pgx.Conn, tables []uint32) ([]foreignKey, error) {
	// UNION drops a table that was met before, so a cycle ends.
	rows, err := c.Query(ctx, `
		with recursive hit(relid) as (
			select pg_catalog.unnest($1::pg_catalog.oid[])
			union
			select k.conrelid
			from hit
			cross join lateral (
				select hit.relid
				union select t.relid from pg_catalog.pg_partition_tree(hit.relid) t
				union select a.relid from pg_catalog.pg_partition_ancestors(hit.relid) a
			) near(relid)
			join pg_catalog.pg_constraint k on k.confrelid = near.relid
			where k.contype = 'f' and k.conparentid = '0' and k.confdeltype = 'c'
		),
		near(relid, below) as (
			select hit.relid, false from hit
			union select t.relid, t.relid::pg_catalog.oid <> hit.relid from hit, pg_catalog.pg_partition_tree(hit.relid) t
			union select a.relid, false from hit, pg_catalog.pg_partition_ancestors(hit.relid) a
		),
		roots(relid, below) as (
			select r, false from pg_catalog.unnest($1::pg_catalog.oid[]) r
			union select t.relid, t.relid::pg_catalog.oid <> r from pg_catalog.unnest($1::pg_catalog.oid[]) r, pg_catalog.pg_partition_tree(r) t
			union select a.relid, false from pg_catalog.unnest($1::pg_catalog.oid[]) r, pg_catalog.pg_partition_ancestors(r) a
		)
		select pg_catalog.quote_ident(n.nspname) || '.' || pg_catalog.quote_ident(c.relname),
		       case k.confdeltype when 'c' then 'delete' else 'clear' end,
		       k.confrelid in (select relid from roots where not below)
		         and pg_catalog.has_schema_privilege(n.oid, 'USAGE')
		         and pg_catalog.has_table_privilege(c.oid, 'SELECT')
		         and not pg_catalog.row_security_active(c.oid),
		       k.conrelid in (select relid from roots),
		       c.relkind = 'p',
		       (select pg_catalog.array_agg(pg_catalog.quote_ident(a.attname) order by u.n)
		        from pg_catalog.unnest(k.conkey) with ordinality u(num, n)
		        join pg_catalog.pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.num),
		       (select pg_catalog.array_agg(pg_catalog.quote_ident(a.attname) order by u.n)
		        from pg_catalog.unnest(k.confkey) with ordinality u(num, n)
		        join pg_catalog.pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.num),
		       (select pg_catalog.array_agg('OPERATOR(' || pg_catalog.quote_ident(ns.nspname) || '.' || o.oprname::pg_catalog.text || ')' order by u.n)
		        from pg_catalog.unnest(k.conpfeqop) with ordinality u(op, n)
		        join pg_catalog.pg_operator o on o.oid = u.op
		        join pg_catalog.pg_namespace ns on ns.oid = o.oprnamespace)
		from pg_catalog.pg_constraint k
		join pg_catalog.pg_class c on c.oid = k.conrelid
		join pg_catalog.pg_namespace n on n.oid = c.relnamespace
		where k.contype = 'f' and k.conparentid = '0' and k.confdeltype in ('c', 'n', 'd')
		  and k.confrelid in (select relid from near)
		order by k.confrelid in (select relid from roots) desc, 2 desc, 1, k.oid`, tables)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (foreignKey, error) {
		var k foreignKey
		err := row.Scan(&k.table, &k.action, &k.countable, &k.loops, &k.partitioned, &k.columns, &k.refers, &k.equal)
		return k, err
	})
}

// countLinked counts the rows that link to the deleted ones, up to one more than
// maxLinked.
func countLinked(ctx context.Context, c *pgx.Conn, k foreignKey, deletes []planned) (int, error) {
	info := deletes[0].info
	args := make([]any, len(info.key))
	arrays, names, on := make([]string, len(args)), make([]string, len(args)), make([]string, len(args))
	for i, column := range info.key {
		texts := make([]string, len(deletes))
		for j := range deletes {
			texts[j] = deletes[j].keyText(deletes[j].info.key[i])
		}
		args[i] = texts
		arrays[i] = fmt.Sprintf("pg_catalog.unnest($%d::pg_catalog.text[])", i+1)
		names[i] = fmt.Sprintf("k%d", i+1)
		on[i] = fmt.Sprintf("p.%s %s d.k%d::%s", info.columns[column].name, info.equal[i], i+1, info.columns[column].base)
	}
	links := make([]string, len(k.columns))
	for i, name := range k.columns {
		links[i] = fmt.Sprintf("p.%s %s c.%s", k.refers[i], k.equal[i], name)
	}
	table := k.table
	if !k.partitioned {
		table = "ONLY " + table // a foreign key leaves out what inherits from it
	}

	var n int
	err := c.QueryRow(ctx, fmt.Sprintf(
		"SELECT pg_catalog.count(*) FROM (SELECT FROM %s c WHERE EXISTS (SELECT FROM %s p JOIN ROWS FROM (%s) d(%s) ON %s WHERE %s) LIMIT %d) x",
		table, info.name, strings.Join(arrays, ", "), strings.Join(names, ", "),
		strings.Join(on, " AND "), strings.Join(links, " AND "), maxLinked+1), args...).Scan(&n)
	return n, err
}
