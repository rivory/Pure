package query

import (
	"context"
	"encoding/binary"
	"hash/maphash"

	"github.com/jackc/pgx/v5"
)

// Edit says what the user may change in a result set. Reason, when set, is why
// nothing can be.
type Edit struct {
	Reason string `json:"reason,omitempty"`
	// Table is the name of the table, as SQL.
	Table string `json:"table"`
	// CanDelete: the role may delete rows of the table.
	CanDelete bool `json:"canDelete"`
	// CanInsert: the role may add rows to the table.
	CanInsert bool `json:"canInsert"`
	// Columns are in the order of the columns of the result.
	Columns []EditColumn `json:"columns"`
}

// EditColumn says whether the cells of a column can be changed.
type EditColumn struct {
	// Attnum is the number of the column in the table, 0 for an expression.
	Attnum int `json:"attnum"`
	// Key: the column is part of the primary key.
	Key      bool   `json:"key"`
	Editable bool   `json:"editable"`
	Reason   string `json:"reason,omitempty"`
	NotNull  bool   `json:"notNull"`
	// Insertable: a new row can be given a value for the column, which for a key
	// is not the same as Editable. InsertReason is why not.
	Insertable   bool   `json:"insertable"`
	InsertReason string `json:"insertReason,omitempty"`
	// Default is what the column gets when a new row says nothing about it, as
	// the table writes it. It is empty when that is NULL.
	Default string `json:"default,omitempty"`
}

// editInfo is what writing to the table of a result set needs.
type editInfo struct {
	name string // schema and table, quoted where needed
	// key holds the columns of the result that make the primary key, in its order.
	key []int
	// equal holds the operator that compares each of them, with its schema.
	equal   []string
	columns []editColumn // by column of the result
	edit    Edit
	// plainInsert: an INSERT cannot be asked for the key of the row it made. A
	// rule may not answer, and a policy may hide the row from the role that adds it.
	plainInsert bool
}

type editColumn struct {
	attnum int16
	name   string // quoted where needed
	plain  string // as it is
	// base is the type to cast a text to. It is the type under a domain and
	// carries no length, so that storing the value checks both: a cast to
	// varchar(3) would cut the text without a word.
	base string
	// maxLen is the n of varchar(n) and char(n), 0 for none.
	maxLen int
}

// hashSeed is made anew each time the application starts: the hashes stay in
// memory.
var hashSeed = maphash.MakeSeed()

// nullHash is the hash of NULL, which no value has.
const nullHash = 0

// hashSize is what the hash of a cell costs.
const hashSize = 8

// hashCell hashes a value as it came over the wire, before anything is lost in
// showing it.
func hashCell(typeOID uint32, format int16, raw []byte) uint64 {
	if raw == nil {
		return nullHash
	}
	var h maphash.Hash
	h.SetSeed(hashSeed)
	var head [6]byte
	binary.BigEndian.PutUint32(head[:4], typeOID)
	binary.BigEndian.PutUint16(head[4:], uint16(format))
	_, _ = h.Write(head[:])
	_, _ = h.Write(raw)
	if sum := h.Sum64(); sum != nullHash {
		return sum
	}
	return 1
}

// keyTypes are the types whose value on screen names the row exactly. The key is
// compared by hash as well when the row is found.
var keyTypes = map[string]bool{
	"bool": true, "int2": true, "int4": true, "int8": true, "oid": true,
	"float4": true, "float8": true, "numeric": true,
	"text": true, "varchar": true, "bpchar": true, "name": true, "uuid": true,
	"date": true, "timestamp": true, "timestamptz": true, "time": true,
	"inet": true, "cidr": true, "macaddr": true,
	// A type the driver does not know, an enum for one, comes as its own text.
	"": true,
}

func readOnly(reason string) (Edit, *editInfo) {
	return Edit{Reason: reason, Columns: []EditColumn{}}, nil
}

// firstNormalOID is the first OID of what users create.
const firstNormalOID = 16384

// resolveEdit asks the catalog what can be changed in a result with these
// columns. The statement was found to read one table (see readsOneTable). An
// error is one of the connection or the server.
func resolveEdit(ctx context.Context, c *pgx.Conn, columns []Column) (Edit, *editInfo, error) {
	var oid uint32
	for _, col := range columns {
		if col.TableOID == 0 {
			continue
		}
		if oid != 0 && col.TableOID != oid {
			e, i := readOnly(reasonNotSimple)
			return e, i, nil
		}
		oid = col.TableOID
	}
	if oid == 0 {
		e, i := readOnly("No column of this result comes from a table.")
		return e, i, nil
	}

	t, err := readTable(ctx, c, oid)
	if err != nil {
		return Edit{}, nil, err
	}
	if reason := t.refusal(oid); reason != "" {
		e, i := readOnly(reason)
		return e, i, nil
	}

	attrs, err := readAttributes(ctx, c, oid)
	if err != nil {
		return Edit{}, nil, err
	}

	info := &editInfo{name: t.name, columns: make([]editColumn, len(columns)), plainInsert: t.plainInsert}
	inKey := map[int16]bool{}
	for _, k := range t.key {
		inKey[k] = true
		at := -1
		for i, col := range columns {
			if col.TableOID == oid && col.attnum == k {
				at = i
				break
			}
		}
		if at < 0 {
			e, i := readOnly("The primary key is not in the result. Add it to the SELECT to edit rows.")
			return e, i, nil
		}
		if !keyTypes[columns[at].TypeName] {
			e, i := readOnly("The primary key has a type that cannot be used to find a row here.")
			return e, i, nil
		}
		equal, err := equalOf(ctx, c, oid, k, columns[at].TypeName)
		if err != nil {
			return Edit{}, nil, err
		}
		info.equal = append(info.equal, equal)
		info.key = append(info.key, at)
	}

	edit := Edit{Table: t.name, CanDelete: t.canDelete && t.canLock, CanInsert: t.canInsert, Columns: make([]EditColumn, len(columns))}
	writable := edit.CanDelete || edit.CanInsert
	for i, col := range columns {
		out := &edit.Columns[i]
		if col.TableOID == 0 {
			out.Reason = "This is an expression, not a column of the table."
			out.InsertReason = out.Reason
			continue
		}
		a, ok := attrs[col.attnum]
		if !ok {
			out.Reason = "This is a system column."
			out.InsertReason = out.Reason
			continue
		}
		info.columns[i] = a.editColumn
		out.Attnum, out.Key, out.NotNull, out.Default = int(a.attnum), inKey[a.attnum], a.notNull, a.fallback
		switch {
		case a.generated:
			out.InsertReason = "The database computes this column."
		case a.identityAlways:
			out.InsertReason = "The database numbers this column."
		case !a.canInsert:
			out.InsertReason = "Your role may not fill in this column."
		default:
			out.Insertable = true
		}
		switch {
		case out.Key:
			out.Reason = "The primary key finds the row, so it cannot be changed here."
		case a.generated:
			out.Reason = "The database computes this column."
		case a.identityAlways:
			out.Reason = "The database numbers this column."
		case !a.canUpdate:
			out.Reason = "Your role may not change this column."
		default:
			out.Editable, writable = true, true
		}
	}
	if !writable {
		if !t.canDelete && !t.canLock && !t.canInsert {
			e, i := readOnly("Your role may not change this table.")
			return e, i, nil
		}
		edit.Reason = "Nothing in this result can be changed."
	}
	info.edit = edit
	return edit, info, nil
}

type tableInfo struct {
	name      string
	kind      string
	system    bool
	parent    bool // other tables inherit from it, without being partitions
	readOnly  bool
	canDelete bool
	canLock   bool
	canInsert bool
	// plainInsert is as in editInfo.
	plainInsert bool
	key         []int16
}

func (t tableInfo) refusal(oid uint32) string {
	switch {
	case t.name == "":
		return "The table is no longer there."
	case t.kind == "v" || t.kind == "m":
		return "This is a view. Its rows cannot be edited here."
	case t.kind != "r" && t.kind != "p":
		return "Only the rows of a table can be edited."
	case t.system || oid < firstNormalOID:
		return "This is a system table."
	case t.parent:
		return "Other tables inherit from this one, so its key does not name one row."
	case t.readOnly:
		return "This connection is read-only."
	case len(t.key) == 0:
		return "This table has no primary key, so a row cannot be told from the others."
	}
	return ""
}

func readTable(ctx context.Context, c *pgx.Conn, oid uint32) (tableInfo, error) {
	var t tableInfo
	err := c.QueryRow(ctx, `
		select pg_catalog.quote_ident(n.nspname) || '.' || pg_catalog.quote_ident(c.relname),
		       c.relkind::text,
		       n.nspname in ('pg_catalog', 'information_schema', 'pg_toast'),
		       c.relkind = 'r' and exists (select from pg_catalog.pg_inherits i where i.inhparent = c.oid),
		       pg_catalog.current_setting('transaction_read_only') = 'on',
		       pg_catalog.has_table_privilege(c.oid, 'DELETE'),
		       pg_catalog.has_any_column_privilege(c.oid, 'UPDATE'),
		       pg_catalog.has_any_column_privilege(c.oid, 'INSERT'),
		       c.relrowsecurity or c.relhasrules,
		       coalesce((select k.conkey from pg_catalog.pg_constraint k
		                 where k.conrelid = c.oid and k.contype = 'p'), '{}')
		from pg_catalog.pg_class c
		join pg_catalog.pg_namespace n on n.oid = c.relnamespace
		where c.oid = $1`, oid).
		Scan(&t.name, &t.kind, &t.system, &t.parent, &t.readOnly, &t.canDelete, &t.canLock, &t.canInsert, &t.plainInsert, &t.key)
	if err == pgx.ErrNoRows {
		return tableInfo{}, nil
	}
	return t, err
}

type attribute struct {
	editColumn
	notNull        bool
	generated      bool
	identityAlways bool
	canUpdate      bool
	canInsert      bool
	// fallback is the default of the column, or else that of its domain.
	fallback string
}

func readAttributes(ctx context.Context, c *pgx.Conn, oid uint32) (map[int16]attribute, error) {
	// under goes from the type of the column down to the one its domains are of.
	rows, err := c.Query(ctx, `
		select a.attnum, a.attname::text, pg_catalog.quote_ident(a.attname),
		       pg_catalog.format_type(u.type, -1),
		       case when u.type in ('pg_catalog.varchar'::pg_catalog.regtype::pg_catalog.oid, 'pg_catalog.bpchar'::pg_catalog.regtype::pg_catalog.oid)
		                 and u.typmod > 4 then u.typmod - 4 else 0 end,
		       u.not_null, a.attgenerated <> '', a.attidentity = 'a',
		       pg_catalog.has_column_privilege(a.attrelid, a.attnum, 'UPDATE'),
		       pg_catalog.has_column_privilege(a.attrelid, a.attnum, 'INSERT'),
		       case when a.attidentity <> '' then 'the next number'
		            when a.attgenerated <> '' then ''
		            else coalesce(pg_catalog.pg_get_expr(d.adbin, d.adrelid), own.typdefault, '') end
		from pg_catalog.pg_attribute a
		join pg_catalog.pg_type own on own.oid = a.atttypid
		left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
		cross join lateral (
			with recursive under as (
				select a.atttypid as type, a.atttypmod as typmod, a.attnotnull as not_null
				union all
				select t.typbasetype, t.typtypmod, under.not_null or t.typnotnull
				from under join pg_catalog.pg_type t on t.oid = under.type
				where t.typtype = 'd'
			)
			select under.* from under join pg_catalog.pg_type t on t.oid = under.type
			where t.typtype <> 'd'
		) u
		where a.attrelid = $1 and a.attnum > 0 and not a.attisdropped`, oid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := map[int16]attribute{}
	for rows.Next() {
		var a attribute
		if err := rows.Scan(&a.attnum, &a.plain, &a.name, &a.base, &a.maxLen,
			&a.notNull, &a.generated, &a.identityAlways, &a.canUpdate, &a.canInsert, &a.fallback); err != nil {
			return nil, err
		}
		out[a.attnum] = a
	}
	return out, rows.Err()
}
