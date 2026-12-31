package schema

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// The catalog is read from pg_catalog, not information_schema: it is faster,
// and information_schema leaves out whatever the role does not own.
//
// All of it goes in one batch inside one read-only repeatable read transaction,
// so it is one round trip and the six answers agree with each other.

// notInternal leaves out the schemas that are never shown: TOAST and the
// temporary schemas of other sessions.
const notInternal = `n.nspname !~ '^pg_(toast|temp_|toast_temp_)' AND has_schema_privilege(n.oid, 'USAGE')`

const (
	schemasSQL = `
		SELECT n.nspname::text, (n.nspname ~ '^pg_' OR n.nspname = 'information_schema')
		FROM pg_namespace n
		WHERE ` + notInternal + `
		ORDER BY n.nspname`

	relationsSQL = `
		SELECT c.oid::int8, n.nspname::text, c.relname::text, c.relkind::text,
		       COALESCE(pn.nspname::text, ''), COALESCE(pc.relname::text, ''),
		       c.reltuples::float8, has_table_privilege(c.oid, 'SELECT'),
		       CASE WHEN c.relkind IN ('v', 'm') THEN COALESCE(pg_get_viewdef(c.oid, true), '') ELSE '' END
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		LEFT JOIN pg_inherits i ON i.inhrelid = c.oid AND c.relispartition
		LEFT JOIN pg_class pc ON pc.oid = i.inhparent
		LEFT JOIN pg_namespace pn ON pn.oid = pc.relnamespace
		WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND ` + notInternal + `
		ORDER BY n.nspname, c.relname`

	columnsSQL = `
		SELECT a.attrelid::int8, a.attname::text, format_type(a.atttypid, a.atttypmod),
		       a.attnotnull, COALESCE(pg_get_expr(d.adbin, d.adrelid), ''), a.attidentity::text,
		       a.attgenerated <> ''
		FROM pg_attribute a
		JOIN pg_class c ON c.oid = a.attrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
		WHERE a.attnum > 0 AND NOT a.attisdropped
		  AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND ` + notInternal + `
		ORDER BY a.attrelid, a.attnum`

	constraintsSQL = `
		SELECT con.conrelid::int8, con.conname::text, con.contype::text,
		       ARRAY(SELECT a.attname::text FROM unnest(con.conkey) WITH ORDINALITY k(n, o)
		             JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n ORDER BY k.o),
		       con.confrelid::int8,
		       ARRAY(SELECT a.attname::text FROM unnest(con.confkey) WITH ORDINALITY k(n, o)
		             JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.n ORDER BY k.o),
		       pg_get_constraintdef(con.oid),
		       con.confdeltype::text, con.contype = 'f' AND ` + keyIndexed + `, con.conparentid <> 0
		FROM pg_constraint con
		JOIN pg_class c ON c.oid = con.conrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE con.contype IN ('p', 'u', 'f', 'c', 'x') AND ` + notInternal + `
		ORDER BY con.conrelid, con.contype, con.conname`

	indexesSQL = `
		SELECT i.indrelid::int8, ic.relname::text, i.indisunique, i.indisprimary,
		       pg_get_indexdef(i.indexrelid)
		FROM pg_index i
		JOIN pg_class ic ON ic.oid = i.indexrelid
		JOIN pg_class c ON c.oid = i.indrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relkind IN ('r', 'p', 'm') AND ` + notInternal + `
		ORDER BY i.indrelid, ic.relname`

	// objectsSQL lists functions, procedures, aggregates, sequences and enum
	// types outside the system schemas. Members of extensions are left out,
	// and so are the sequences of identity columns, which belong to their
	// column; those of serial columns are listed.
	objectsSQL = `
		SELECT * FROM (
			SELECT n.nspname::text, p.proname::text,
			       CASE p.prokind WHEN 'f' THEN 'function' WHEN 'p' THEN 'procedure' ELSE 'aggregate' END,
			       ARRAY(SELECT format_type(u.t, NULL) FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY u(t, o) ORDER BY u.o),
			       CASE p.prokind WHEN 'f' THEN 1 WHEN 'p' THEN 2 ELSE 3 END
			FROM pg_proc p
			JOIN pg_namespace n ON n.oid = p.pronamespace
			WHERE p.prokind IN ('f', 'p', 'a') AND ` + userSchema + `
			  AND NOT EXISTS (SELECT 1 FROM pg_depend d
			                  WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
			UNION ALL
			SELECT n.nspname::text, c.relname::text, 'sequence', ARRAY[]::text[], 4
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE c.relkind = 'S' AND ` + userSchema + `
			  AND NOT EXISTS (SELECT 1 FROM pg_depend d
			                  WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('e', 'i'))
			UNION ALL
			SELECT n.nspname::text, t.typname::text, 'enum', ARRAY[]::text[], 5
			FROM pg_type t
			JOIN pg_namespace n ON n.oid = t.typnamespace
			WHERE t.typtype = 'e' AND ` + userSchema + `
			  AND NOT EXISTS (SELECT 1 FROM pg_depend d
			                  WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
		) o
		ORDER BY 1, 5, 2, 4`
)

// userSchema keeps the schemas of objectsSQL to those that are not system
// ones: pg_catalog alone has thousands of functions.
const userSchema = notInternal + ` AND NOT (n.nspname ~ '^pg_' OR n.nspname = 'information_schema')`

// keyIndexed is true when an index has the columns of the constraint con first,
// in any order. An index that is not valid or is partial does not count, nor
// does one that cannot look up a value (only btree and hash can).
const keyIndexed = `EXISTS (
	SELECT 1 FROM pg_index i
	JOIN pg_class ic ON ic.oid = i.indexrelid
	JOIN pg_am am ON am.oid = ic.relam AND am.amname IN ('btree', 'hash')
	WHERE i.indrelid = con.conrelid AND i.indisvalid AND i.indpred IS NULL
	  AND i.indnkeyatts >= cardinality(con.conkey)
	  AND (i.indkey::int2[])[0:cardinality(con.conkey) - 1] @> con.conkey)`

var deleteRules = map[string]string{
	"a": "no action",
	"r": "restrict",
	"c": "cascade",
	"n": "set null",
	"d": "set default",
}

var constraintKinds = map[string]string{
	"p": ConstraintPrimary,
	"u": ConstraintUnique,
	"f": ConstraintForeign,
	"c": ConstraintCheck,
	"x": ConstraintExclusion,
}

var relationKinds = map[string]string{
	"r": KindTable,
	"p": KindPartitioned,
	"v": KindView,
	"m": KindMatView,
	"f": KindForeign,
}

var identityKinds = map[string]string{"a": "always", "d": "by default"}

// read reads the snapshot of the database the pool is for.
func read(ctx context.Context, pool *pgxpool.Pool, database string) (*Snapshot, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()

	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(context.WithoutCancel(ctx)) //nolint:errcheck // read only

	var batch pgx.Batch
	for _, q := range []string{schemasSQL, relationsSQL, columnsSQL, constraintsSQL, indexesSQL, objectsSQL} {
		batch.Queue(q)
	}
	results := tx.SendBatch(ctx, &batch)
	defer results.Close()

	// Schemas.
	rows, err := results.Query()
	if err != nil {
		return nil, err
	}
	type schemaRow struct {
		Name   string
		System bool
	}
	schemaRows, err := pgx.CollectRows(rows, pgx.RowToStructByPos[schemaRow])
	if err != nil {
		return nil, err
	}
	snap := &Snapshot{Database: database, ReadAt: time.Now().UTC(), Schemas: make([]Schema, 0, len(schemaRows)), ForeignKeys: []ForeignKey{}}
	bySchema := map[string]int{}
	for _, r := range schemaRows {
		bySchema[r.Name] = len(snap.Schemas)
		snap.Schemas = append(snap.Schemas, Schema{Name: r.Name, System: r.System, Relations: []Relation{}, Objects: []SchemaObject{}})
	}

	// Relations, found again by oid for the rows that follow.
	type relRow struct {
		OID                  int64
		Schema, Name, Kind   string
		ParentSchema, Parent string
		Tuples               float64
		CanSelect            bool
		Definition           string
	}
	rows, err = results.Query()
	if err != nil {
		return nil, err
	}
	relRows, err := pgx.CollectRows(rows, pgx.RowToStructByPos[relRow])
	if err != nil {
		return nil, err
	}
	type position struct{ schema, relation int }
	byOID := map[int64]position{}
	for _, r := range relRows {
		si, ok := bySchema[r.Schema]
		if !ok {
			continue
		}
		rel := Relation{
			OID:          uint32(r.OID),
			Name:         r.Name,
			Kind:         relationKinds[r.Kind],
			ParentSchema: r.ParentSchema,
			Parent:       r.Parent,
			CanSelect:    r.CanSelect,
			Definition:   strings.TrimSuffix(strings.TrimSpace(r.Definition), ";"),
			Columns:      []Column{},
			Constraints:  []Constraint{},
			Indexes:      []Index{},
		}
		if r.Tuples >= 0 {
			n := int64(r.Tuples)
			rel.Rows = &n
		}
		byOID[r.OID] = position{si, len(snap.Schemas[si].Relations)}
		snap.Schemas[si].Relations = append(snap.Schemas[si].Relations, rel)
	}
	relation := func(oid int64) *Relation {
		p, ok := byOID[oid]
		if !ok {
			return nil
		}
		return &snap.Schemas[p.schema].Relations[p.relation]
	}

	// Columns.
	rows, err = results.Query()
	if err != nil {
		return nil, err
	}
	type columnRow struct {
		OID               int64
		Name, Type        string
		NotNull           bool
		Default, Identity string
		Generated         bool
	}
	columnRows, err := pgx.CollectRows(rows, pgx.RowToStructByPos[columnRow])
	if err != nil {
		return nil, err
	}
	for _, r := range columnRows {
		if rel := relation(r.OID); rel != nil {
			rel.Columns = append(rel.Columns, Column{
				Name: r.Name, Type: r.Type, NotNull: r.NotNull,
				Default: r.Default, Identity: identityKinds[r.Identity],
				Generated: r.Generated,
			})
		}
	}

	// Constraints, and the foreign key graph.
	rows, err = results.Query()
	if err != nil {
		return nil, err
	}
	type constraintRow struct {
		OID        int64
		Name, Kind string
		Columns    []string
		RefOID     int64
		RefColumns []string
		Definition string
		OnDelete   string
		Indexed    bool
		Inherited  bool
	}
	constraintRows, err := pgx.CollectRows(rows, pgx.RowToStructByPos[constraintRow])
	if err != nil {
		return nil, err
	}
	for _, r := range constraintRows {
		rel := relation(r.OID)
		if rel == nil {
			continue
		}
		c := Constraint{Name: r.Name, Kind: constraintKinds[r.Kind], Columns: r.Columns, Definition: r.Definition}
		if c.Kind == ConstraintForeign {
			if ref := relation(r.RefOID); ref != nil {
				c.RefSchema = snap.Schemas[byOID[r.RefOID].schema].Name
				c.RefTable = ref.Name
				c.RefColumns = r.RefColumns
				snap.ForeignKeys = append(snap.ForeignKeys, ForeignKey{
					Name:        r.Name,
					FromSchema:  snap.Schemas[byOID[r.OID].schema].Name,
					FromTable:   rel.Name,
					FromColumns: r.Columns,
					ToSchema:    c.RefSchema,
					ToTable:     c.RefTable,
					ToColumns:   r.RefColumns,
					OnDelete:    deleteRules[r.OnDelete],
					Indexed:     r.Indexed,
					Inherited:   r.Inherited,
				})
			}
		}
		rel.Constraints = append(rel.Constraints, c)
	}

	// Indexes.
	rows, err = results.Query()
	if err != nil {
		return nil, err
	}
	type indexRow struct {
		OID             int64
		Name            string
		Unique, Primary bool
		Definition      string
	}
	indexRows, err := pgx.CollectRows(rows, pgx.RowToStructByPos[indexRow])
	if err != nil {
		return nil, err
	}
	for _, r := range indexRows {
		if rel := relation(r.OID); rel != nil {
			rel.Indexes = append(rel.Indexes, Index{Name: r.Name, Unique: r.Unique, Primary: r.Primary, Definition: r.Definition})
		}
	}

	// Functions, sequences and enum types.
	rows, err = results.Query()
	if err != nil {
		return nil, err
	}
	type objectRow struct {
		Schema, Name, Kind string
		Args               []string
		Rank               int32
	}
	objectRows, err := pgx.CollectRows(rows, pgx.RowToStructByPos[objectRow])
	if err != nil {
		return nil, err
	}
	for _, r := range objectRows {
		si, ok := bySchema[r.Schema]
		if !ok {
			continue
		}
		o := SchemaObject{Name: r.Name, Kind: r.Kind}
		if len(r.Args) > 0 {
			o.Args = r.Args
		}
		snap.Schemas[si].Objects = append(snap.Schemas[si].Objects, o)
	}

	if err := results.Close(); err != nil {
		return nil, fmt.Errorf("read the catalog: %w", err)
	}

	return snap, nil
}
