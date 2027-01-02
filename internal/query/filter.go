package query

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"unicode/utf8"

	"pureSQL/internal/apperr"

	"github.com/jackc/pgx/v5"
)

// Filtering the rows of a table is writing its WHERE for the user. The SQL of the
// editor is the only state: nothing here is kept, and nothing is run.

// Kinds of a FilterChange.
const (
	FilterInclude = "include" // only the rows with the value of a cell
	FilterExclude = "exclude" // the rows without it, those with NULL too
	FilterRemove  = "remove"  // without one of the conditions
	FilterClear   = "clear"   // without any
)

// FilterChange is a change of the conditions of a SELECT from one table.
type FilterChange struct {
	SQL  string `json:"sql"`
	Kind string `json:"kind"`
	// The cell to include or exclude, in a result that SQL gave. Row is the number
	// of the row (see Page.RowIDs).
	ResultID string `json:"resultId,omitempty"`
	Row      int    `json:"row,omitempty"`
	Column   int    `json:"column,omitempty"`
	// Condition is the one to remove, by its place in what Conditions returns.
	Condition int `json:"condition,omitempty"`
}

// maxFilterValue is the longest value written into the SQL, in bytes.
const maxFilterValue = 10_000

// Conditions are the conditions of the WHERE of a SELECT from one table that AND
// joins, as they are written. There is none for a statement that is not
// recognised.
func Conditions(sql string) []string {
	w, err := parseWhere(sql)
	if err != nil {
		return []string{}
	}
	return w.conditions()
}

// Filter returns the SQL with its conditions changed. It runs nothing but a read
// of the catalog.
func (s *Session) Filter(ctx context.Context, change FilterChange) (string, error) {
	w, err := parseWhere(change.SQL)
	if err != nil {
		return "", err
	}
	switch change.Kind {
	case FilterRemove:
		return w.remove(change.Condition)
	case FilterClear:
		return w.clear(), nil
	case FilterInclude, FilterExclude:
	default:
		return "", invalid("Unknown kind of filter: %q.", change.Kind)
	}

	if w.renames {
		return "", invalid("The query gives the columns of its table other names. Write the condition in the SQL.")
	}
	column, value, err := s.engine.results.value(change.ResultID, s.id, change.Row, change.Column)
	if err != nil {
		return "", err
	}
	if !filterable(column) {
		return "", invalid("The rows cannot be filtered by %s here. Write the condition in the SQL.", column.Name)
	}
	text, err := filterText(column, value)
	if err != nil {
		return "", err
	}

	ctx, done, err := s.start(ctx)
	if err != nil {
		return "", err
	}
	defer done()
	if s.cs.Conn.PgConn().TxStatus() == 'E' {
		return "", invalid("The transaction failed. Roll it back first.")
	}
	target, err := readFilterTarget(ctx, s.cs.Conn, column)
	if err != nil {
		return "", s.readFailed(err)
	}
	if target == nil {
		return "", apperr.New(apperr.CodeConflict, "The table was changed since these rows were read. Run the query again.")
	}
	if target.cast == "" && column.TypeName == "" {
		return "", invalid("The rows cannot be filtered by a value of the type of %s here. Write the condition in the SQL.", column.Name)
	}
	return w.add(w.condition(target, text, change.Kind == FilterExclude)), nil
}

// value is a cell of a result set of a session.
func (s *resultStore) value(id, session string, row, column int) (Column, any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	e := s.sets[id]
	if e == nil || e.session != session {
		return Column{}, nil, discarded()
	}
	if row < 0 || row >= len(e.rows) || column < 0 || column >= len(e.columns) {
		return Column{}, nil, invalid("That cell is not in the result.")
	}
	return e.columns[column], e.rows[row][column], nil
}

// filterable reports whether the rows can be filtered by the values of a column of
// a result: one of the table, not a system one, of a type whose value on screen
// is all of it. Of a type the driver does not know, only the server can tell.
func filterable(c Column) bool {
	return c.TableOID != 0 && c.attnum > 0 && keyTypes[c.TypeName]
}

// markFilterable says in the set which columns its rows can be filtered by.
func (s *Session) markFilterable(ctx context.Context, set *ResultSet, sql string) {
	w, err := parseWhere(sql)
	if err != nil || w.renames {
		return
	}
	unknown := []uint32{}
	for i := range set.Columns {
		c := &set.Columns[i]
		c.Filterable = filterable(*c)
		if c.Filterable && c.TypeName == "" {
			unknown = append(unknown, c.TypeOID)
		}
	}
	// Not in the user's transaction, which a failure here would break. There, and
	// when it fails, the column is offered, and Filter refuses it if it must.
	if len(unknown) == 0 || s.cs.Conn.PgConn().TxStatus() != 'I' {
		return
	}
	rows, _ := s.cs.Conn.Query(ctx, "select t.oid from pg_catalog.pg_type t where t.oid "+pgEqual+" any($1) and "+textLike, unknown)
	known, err := pgx.CollectRows(rows, pgx.RowTo[uint32])
	if err != nil {
		slog.Warn("could not read the types of a result", "err", err)
		return
	}
	for i := range set.Columns {
		if c := &set.Columns[i]; c.TypeName == "" && !slices.Contains(known, c.TypeOID) {
			c.Filterable = false
		}
	}
}

// textLike is true of a type, as t, that is an enum or a text in its own way, as
// citext is: its value is a text and nothing else.
const textLike = "(t.typtype " + pgEqual + " 'e' or t.typcategory " + pgEqual + " 'S')"

// filterText is a value as PostgreSQL reads it, nil for NULL. It refuses one that
// would not read back as the same.
func filterText(c Column, value any) (*string, error) {
	if value == nil {
		return nil, nil
	}
	text := plain(value, c.TypeName)
	switch {
	case !utf8.ValidString(text):
		return nil, invalid("This value is not valid text, so the rows cannot be filtered by it.")
	case len(text) > maxFilterValue:
		return nil, invalid("This value is too long to filter by.")
	}
	switch c.TypeName {
	case "date", "timestamp", "timestamptz":
		// Go writes the years before Christ as 0 and below, which PostgreSQL does not.
		if text != "-infinity" && (strings.HasPrefix(text, "-") || strings.HasPrefix(text, "0000")) {
			return nil, invalid("A date before Christ cannot be used to filter the rows here.")
		}
	}
	return &text, nil
}

// filterTarget is the column that a condition is about.
type filterTarget struct {
	name string // quoted where needed
	// cast is the type to compare it as, "" for its own.
	cast string
	// bare: an operator can be written without its schema.
	bare bool
}

// filterCasts are the types without an = of their own in pg_catalog, with the one
// that compares them there.
var filterCasts = map[string]string{"varchar": "text", "cidr": "inet"}

// readFilterTarget reads the column of a result in its table. It returns nil when
// the column is gone, and a target with no cast for a type that is not known to
// the driver and is not like a text.
//
// The condition goes into the user's SQL and runs with the user's search_path, so
// it must not leave the choice of its = to it (see pgEqual). = is safe without its
// schema between two of a type that pg_catalog has an = for, if it is looked up
// there first. So the others are cast, which reads better than an operator with
// its schema: status::text = 'paid'.
func readFilterTarget(ctx context.Context, c *pgx.Conn, column Column) (*filterTarget, error) {
	var t filterTarget
	var own uint32
	var isText bool
	var path []string
	err := c.QueryRow(ctx, `
		select pg_catalog.quote_ident(a.attname), a.atttypid,
		       `+textLike+`,
		       pg_catalog.current_schemas(true)::pg_catalog.text[]
		from pg_catalog.pg_attribute a
		join pg_catalog.pg_type t on t.oid `+pgEqual+` $3
		where a.attrelid `+pgEqual+` $1 and a.attnum `+pgEqual+` $2 and not a.attisdropped`,
		column.TableOID, column.attnum, column.TypeOID).Scan(&t.name, &own, &isText, &path)
	if err == pgx.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	t.cast = filterCasts[column.TypeName]
	switch {
	case column.TypeName == "" && isText:
		t.cast = "text"
	case t.cast == "" && own != column.TypeOID:
		// A domain: the result has the type under it.
		t.cast = column.TypeName
	}
	// An operator is never looked up in the schema of the temporary tables.
	path = slices.DeleteFunc(path, func(name string) bool { return strings.HasPrefix(name, "pg_temp_") })
	t.bare = len(path) > 0 && path[0] == "pg_catalog"
	return &t, nil
}

// condition compares a column with a value, nil for NULL. Excluding a value keeps
// the rows with NULL.
func (w *selectWhere) condition(t *filterTarget, value *string, exclude bool) string {
	if value == nil {
		if exclude {
			return t.name + " " + w.word("IS NOT NULL")
		}
		return t.name + " " + w.word("IS NULL")
	}

	left, quoted := t.name, quoteLiteral(*value)
	if t.cast != "" {
		left += "::"
		if !t.bare {
			left += "pg_catalog."
		}
		left += t.cast
	}
	switch {
	case t.bare && exclude:
		return left + " " + w.word("IS DISTINCT FROM") + " " + quoted
	case t.bare:
		return left + " = " + quoted
	case exclude:
		// IS DISTINCT FROM cannot name the schema of its operator.
		return fmt.Sprintf("(%s %s %s) %s", left, pgEqual, quoted, w.word("IS NOT TRUE"))
	}
	return left + " " + pgEqual + " " + quoted
}

// quoteLiteral writes a text as SQL that reads the same with
// standard_conforming_strings on or off. The editor makes every line break a \n,
// so they are written as escapes.
func quoteLiteral(s string) string {
	quoted := "'" + strings.ReplaceAll(s, "'", "''") + "'"
	if !strings.ContainsAny(s, "\\\r\n") {
		return quoted
	}
	return "E" + strings.NewReplacer(`\`, `\\`, "\r", `\r`, "\n", `\n`).Replace(quoted)
}
