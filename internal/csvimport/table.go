package csvimport

import (
	"context"
	"errors"
	"strings"

	"pureSQL/internal/apperr"
	"pureSQL/internal/model"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Target is the table to import into. Database is "" for the connection's own.
type Target struct {
	ConnectionUUID string `json:"connectionUuid"`
	Database       string `json:"database"`
	Schema         string `json:"schema"`
	Table          string `json:"table"`
}

func (t Target) sql() string { return pgx.Identifier{t.Schema, t.Table}.Sanitize() }

// Table is what an import has to know of its table.
type Table struct {
	// Refusal is why nothing can be imported into it, empty when it can.
	Refusal string        `json:"refusal,omitempty"`
	Columns []TableColumn `json:"columns"`
	// Triggers are the names of those that run on an insert.
	Triggers []string `json:"triggers"`
}

// TableColumn is a column of the table.
type TableColumn struct {
	Name string `json:"name"`
	Type string `json:"type"`
	// Required: a row without a value for it is refused.
	Required bool `json:"required"`
	// Excluded is why it cannot be written, empty when it can.
	Excluded string `json:"excluded,omitempty"`
	// Sequence: its default comes from a sequence, which the values of a file do
	// not move on.
	Sequence bool `json:"sequence"`
}

const (
	relationSQL = `
		SELECT c.oid::int8, c.relkind::text, row_security_active(c.oid),
		       (pg_relation_is_updatable(c.oid, false) & 8) <> 0,
		       current_setting('transaction_read_only') = 'on',
		       ARRAY(SELECT t.tgname::text FROM pg_trigger t
		             WHERE t.tgrelid = c.oid AND NOT t.tgisinternal AND t.tgtype & 4 <> 0
		               AND t.tgenabled IN ('O', 'A') ORDER BY t.tgname)
		FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = $1 AND c.relname = $2`

	// A domain can have a default and refuse NULL by itself.
	tableColumnsSQL = `
		SELECT a.attname::text, format_type(a.atttypid, a.atttypmod),
		       (a.attnotnull OR t.typnotnull) AND NOT a.atthasdef AND a.attidentity = '' AND t.typdefault IS NULL,
		       a.attgenerated <> '', a.attidentity = 'a',
		       has_column_privilege(a.attrelid, a.attnum, 'INSERT'),
		       COALESCE(pg_get_expr(d.adbin, d.adrelid) LIKE 'nextval(%', false) OR EXISTS (
		           SELECT 1 FROM pg_depend p JOIN pg_class s ON s.oid = p.objid AND s.relkind = 'S'
		           WHERE p.classid = 'pg_class'::regclass AND p.refclassid = 'pg_class'::regclass
		             AND p.refobjid = a.attrelid AND p.refobjsubid = a.attnum AND p.deptype IN ('a', 'i'))
		FROM pg_attribute a
		JOIN pg_type t ON t.oid = a.atttypid
		LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
		WHERE a.attrelid = $1::int8::oid AND a.attnum > 0 AND NOT a.attisdropped
		ORDER BY a.attnum`
)

const (
	msgReadOnly       = "This connection is read only, so nothing can be imported."
	msgServerReadOnly = "The server only lets this connection read, so nothing can be imported."
)

// Table reads what can be imported into a table.
func (s *Service) Table(ctx context.Context, t Target) (Table, error) {
	c, err := s.conns.Resolve(ctx, t.ConnectionUUID)
	if err != nil {
		return Table{}, err
	}
	var out Table
	err = s.conns.WithPool(ctx, c, database(c, t), func(pool *pgxpool.Pool) error {
		out, err = readTable(ctx, pool, t)
		return err
	})
	if err != nil {
		return Table{}, err
	}
	if c.ReadOnly {
		out.Refusal = msgReadOnly
	}
	return out, nil
}

func database(c model.Connection, t Target) string {
	if t.Database == "" {
		return c.EffectiveDatabase()
	}
	return t.Database
}

// querier is a pool, or the session of an import.
type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func readTable(ctx context.Context, q querier, t Target) (Table, error) {
	out := Table{Columns: []TableColumn{}, Triggers: []string{}}
	var oid int64
	var kind string
	var secured, insertable, readOnly bool
	err := q.QueryRow(ctx, relationSQL, t.Schema, t.Table).Scan(&oid, &kind, &secured, &insertable, &readOnly, &out.Triggers)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, apperr.New(apperr.CodeNotFound, "This table is not there any more. Refresh the list of tables.")
	}
	if err != nil {
		return out, err
	}

	rows, err := q.Query(ctx, tableColumnsSQL, oid)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	writable := false
	for rows.Next() {
		var c TableColumn
		var generated, always, allowed bool
		if err := rows.Scan(&c.Name, &c.Type, &c.Required, &generated, &always, &allowed, &c.Sequence); err != nil {
			return out, err
		}
		switch {
		case generated:
			c.Excluded = "The database computes it."
		case always:
			c.Excluded = "The database always numbers it itself."
		case !allowed:
			c.Excluded = "Your user may not write it."
		default:
			writable = true
		}
		// Its value is not the file's to give.
		c.Required = c.Required && !generated
		out.Columns = append(out.Columns, c)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}

	switch {
	case kind == "v" || kind == "m":
		out.Refusal = "This is a view. Import into a table."
	case kind != "r" && kind != "p" && kind != "f":
		out.Refusal = "This is not a table."
	case kind == "f" && !insertable:
		out.Refusal = "This foreign table cannot be written."
	case readOnly:
		out.Refusal = msgServerReadOnly
	case secured:
		out.Refusal = "Row-level security applies to your user on this table, and PostgreSQL does not import into such a table."
	case !writable:
		out.Refusal = "No column of this table can be written by your user."
	}
	return out, nil
}

// copySQL is the statement of an import into these columns.
func copySQL(t Target, columns []string) string {
	names := make([]string, len(columns))
	for i, c := range columns {
		names[i] = pgx.Identifier{c}.Sanitize()
	}
	return "COPY " + t.sql() + " (" + strings.Join(names, ", ") + ") FROM STDIN"
}
