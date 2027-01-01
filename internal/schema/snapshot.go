package schema

import "time"

// Snapshot is the structure of one database at one moment: its schemas with
// their tables, views and columns, and the foreign keys between them. It is
// read in one go (see read) and kept until the user refreshes it.
type Snapshot struct {
	Database string    `json:"database"`
	ReadAt   time.Time `json:"readAt"`
	Schemas  []Schema  `json:"schemas"`
	// ForeignKeys is every foreign key as an edge from one table to another:
	// the relations map reads it, and so will the AI phase.
	ForeignKeys []ForeignKey `json:"foreignKeys"`
}

// Schema is a namespace with the relations the role may see in it.
type Schema struct {
	Name string `json:"name"`
	// System is true for pg_catalog, information_schema and the like.
	System    bool       `json:"system"`
	Relations []Relation `json:"relations"`
	// Objects are the functions, sequences and enum types of the schema,
	// those of extensions left out. System schemas have none.
	Objects []SchemaObject `json:"objects"`
}

// Object kinds.
const (
	ObjectFunction  = "function"
	ObjectProcedure = "procedure"
	ObjectAggregate = "aggregate"
	ObjectSequence  = "sequence"
	ObjectEnum      = "enum"
)

// SchemaObject is a schema object other than a relation, shown in the tree by name.
type SchemaObject struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
	// Args are the argument types of a function, procedure or aggregate, as
	// format_type prints them; overloads differ by them.
	Args []string `json:"args,omitempty"`
}

// Relation kinds.
const (
	KindTable       = "table"
	KindPartitioned = "partitioned"
	KindView        = "view"
	KindMatView     = "matview"
	KindForeign     = "foreign"
)

// Relation is a table, view, materialized view or foreign table.
type Relation struct {
	// OID is how a column of a result names the table it came from.
	OID  uint32 `json:"oid"`
	Name string `json:"name"`
	Kind string `json:"kind"`
	// Parent is the partitioned table this one is a partition of, as
	// "schema"."name" parts; empty when it is not a partition.
	ParentSchema string `json:"parentSchema,omitempty"`
	Parent       string `json:"parent,omitempty"`
	// Rows is the planner's estimate, nil when the table was never analysed.
	Rows *int64 `json:"rows"`
	// CanSelect is false when the role may not read the relation. It is still
	// listed, so the tree matches what \dt would show.
	CanSelect bool `json:"canSelect"`
	// Definition is the SELECT of a view or materialized view, as
	// pg_get_viewdef prints it, without the closing semicolon. Empty for the
	// other kinds.
	Definition  string       `json:"definition,omitempty"`
	Columns     []Column     `json:"columns"`
	Constraints []Constraint `json:"constraints"`
	Indexes     []Index      `json:"indexes"`
}

// Column is a column with its type as the server prints it.
type Column struct {
	Name    string `json:"name"`
	Type    string `json:"type"`
	NotNull bool   `json:"notNull"`
	// Default is the default expression, empty when there is none.
	Default string `json:"default,omitempty"`
	// Identity is "always", "by default" or empty.
	Identity string `json:"identity,omitempty"`
	// Generated: the column is computed, and Default is what it is computed by.
	Generated bool `json:"generated,omitempty"`
}

// Constraint kinds.
const (
	ConstraintPrimary   = "primary"
	ConstraintUnique    = "unique"
	ConstraintForeign   = "foreign"
	ConstraintCheck     = "check"
	ConstraintExclusion = "exclusion"
)

// Constraint is a primary key, unique, foreign key, check or exclusion
// constraint of a table.
type Constraint struct {
	Name       string   `json:"name"`
	Kind       string   `json:"kind"`
	Columns    []string `json:"columns"`
	Definition string   `json:"definition"`
	// For a foreign key: the table and columns it points to.
	RefSchema  string   `json:"refSchema,omitempty"`
	RefTable   string   `json:"refTable,omitempty"`
	RefColumns []string `json:"refColumns,omitempty"`
}

// Index is an index of a table or materialized view.
type Index struct {
	Name       string `json:"name"`
	Unique     bool   `json:"unique"`
	Primary    bool   `json:"primary"`
	Definition string `json:"definition"`
}

// ForeignKey is an edge of the foreign key graph.
type ForeignKey struct {
	Name        string   `json:"name"`
	FromSchema  string   `json:"fromSchema"`
	FromTable   string   `json:"fromTable"`
	FromColumns []string `json:"fromColumns"`
	ToSchema    string   `json:"toSchema"`
	ToTable     string   `json:"toTable"`
	ToColumns   []string `json:"toColumns"`
	// OnDelete is the delete rule in lower case: "no action", "restrict",
	// "cascade", "set null" or "set default".
	OnDelete string `json:"onDelete"`
	// Indexed: an index can find the rows that point to a given row, which
	// joins and deletes need.
	Indexed bool `json:"indexed"`
	// Inherited: PostgreSQL made this key for a partition from the key of a
	// partitioned table, which is an edge of its own.
	Inherited bool `json:"inherited"`
}
