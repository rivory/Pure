package query

import (
	"cmp"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"pureSQL/internal/apperr"
)

// A change set is what the user wants to change in rows they see: it names a row
// by its result set and number, never by a key or an old value. Those are looked
// up here, so a mistake on the screen cannot write to another row.

// maxChanges is the most changes applied at once: each one is two round trips,
// inside a transaction that locks the rows.
const maxChanges = 1000

// Kinds of a Change.
const (
	ChangeUpdate = "update"
	ChangeDelete = "delete"
)

// ChangeSet is a list of changes to apply together.
type ChangeSet struct {
	Changes []Change `json:"changes"`
}

// Change is an update or a delete of one row.
type Change struct {
	ResultID string `json:"resultId"`
	// Row is the number of the row in the result set (see Page.RowIDs).
	Row  int    `json:"row"`
	Kind string `json:"kind"`
	// Set holds the new values of an update.
	Set []CellChange `json:"set,omitempty"`
}

// CellChange is the new value of a cell: a text the type of the column reads, or
// nil for NULL. An empty text is not NULL.
type CellChange struct {
	// Column is the index of the column in the result set.
	Column int     `json:"column"`
	Value  *string `json:"value"`
}

// Review is a change set as the user confirms it.
type Review struct {
	Tables  []ReviewTable  `json:"tables"`
	Changes []ReviewChange `json:"changes"`
	// SQL is what the changes amount to, to read and to copy. It is not what is
	// run: that sends the values apart, and compares the old ones exactly.
	SQL string `json:"sql"`
	// Linked are the other tables that the deletes change, through foreign keys.
	// LinkedUnknown says that they could not be read, so there may be some.
	Linked        []LinkedTable `json:"linked,omitempty"`
	LinkedUnknown bool          `json:"linkedUnknown,omitempty"`
}

// ReviewTable counts the rows changed in a table.
type ReviewTable struct {
	Table   string `json:"table"`
	Updates int    `json:"updates"`
	Deletes int    `json:"deletes"`
}

// ReviewChange is one change with the values before and after. For a delete the
// cells are those on screen, and have no After.
type ReviewChange struct {
	// Index is the place of the change in the change set.
	Index int          `json:"index"`
	Kind  string       `json:"kind"`
	Table string       `json:"table"`
	Key   []ReviewCell `json:"key"`
	Cells []ReviewCell `json:"cells"`
}

// ReviewCell is a value of a column; nil is NULL.
type ReviewCell struct {
	Column string  `json:"column"`
	Before *string `json:"before"`
	After  *string `json:"after"`
}

// planned is a change with the row, the table and the values it is about.
type planned struct {
	Change
	index   int
	info    *editInfo
	columns []Column
	row     []any
	hashes  []uint64
}

func invalid(format string, args ...any) error {
	return apperr.New(apperr.CodeValidation, fmt.Sprintf(format, args...))
}

// plan checks a change set against the result sets it is about, and orders it by
// result and row. infoOf gives what is known of the table of a result set now.
func (s *Session) plan(set ChangeSet, infoOf func(resultID string, known *editInfo) (*editInfo, error)) ([]planned, error) {
	if len(set.Changes) == 0 {
		return nil, invalid("There is nothing to apply.")
	}
	if len(set.Changes) > maxChanges {
		return nil, invalid("At most %d changes can be applied at once. There are %d.", maxChanges, len(set.Changes))
	}

	results := map[string]int{} // the order they first appear in
	seen := map[string]bool{}
	out := make([]planned, 0, len(set.Changes))
	for i, c := range set.Changes {
		e, info, err := s.engine.results.editing(c.ResultID, s.id)
		if err != nil {
			return nil, err
		}
		if infoOf != nil {
			if info, err = infoOf(c.ResultID, info); err != nil {
				return nil, err
			}
		}
		if _, ok := results[c.ResultID]; !ok {
			results[c.ResultID] = len(results)
		}
		n := len(e.columns)
		if c.Row < 0 || c.Row >= len(e.rows) || len(e.hashes) != len(e.rows)*n {
			return nil, invalid("That row is not in the result.")
		}
		p := planned{
			Change: c, index: i, info: info, columns: e.columns,
			row: e.rows[c.Row], hashes: e.hashes[c.Row*n : (c.Row+1)*n],
		}
		if err := p.check(); err != nil {
			return nil, err
		}

		// A query can give the same row twice (unnest in its columns).
		id := info.name
		for _, k := range info.key {
			id += "\x00" + strconv.Quote(p.keyText(k))
		}
		if seen[id] {
			return nil, invalid("Two changes are for the same row of %s.", info.name)
		}
		seen[id] = true
		out = append(out, p)
	}
	slices.SortStableFunc(out, func(a, b planned) int {
		return cmp.Or(cmp.Compare(results[a.ResultID], results[b.ResultID]), cmp.Compare(a.Row, b.Row))
	})
	return out, nil
}

// check refuses what cannot be written, before anything is sent.
func (p *planned) check() error {
	switch p.Kind {
	case ChangeDelete:
		if !p.info.edit.CanDelete {
			return invalid("Rows of %s cannot be deleted here.", p.info.name)
		}
		if len(p.Set) > 0 {
			return invalid("A deleted row has no new values.")
		}
		return nil
	case ChangeUpdate:
	default:
		return invalid("Unknown kind of change: %q.", p.Kind)
	}

	if len(p.Set) == 0 {
		return invalid("There is nothing to change in this row.")
	}
	attnums := map[int]bool{}
	for _, c := range p.Set {
		if c.Column < 0 || c.Column >= len(p.columns) {
			return invalid("That column is not in the result.")
		}
		can, col := p.info.edit.Columns[c.Column], p.info.columns[c.Column]
		if !can.Editable {
			return invalid("%s cannot be changed. %s", p.columns[c.Column].Name, can.Reason)
		}
		if attnums[can.Attnum] {
			return invalid("%s is changed twice in the same row.", col.plain)
		}
		attnums[can.Attnum] = true
		if c.Value == nil {
			if can.NotNull {
				return invalid("%s cannot be NULL.", col.plain)
			}
			continue
		}
		// The database refuses most values that are too long, but cuts the
		// spaces at the end, and these two types, without a word.
		limit, size := col.maxLen, utf8.RuneCountInString(*c.Value)
		switch col.base {
		case "name":
			limit, size = 63, len(*c.Value)
		case `"char"`:
			limit, size = 1, len(*c.Value)
		}
		if limit > 0 && size > limit {
			return invalid("The value for %s is too long: %d characters, and the column holds %d.", col.plain, size, limit)
		}
	}
	return nil
}

func (p *planned) keyText(column int) string {
	return plain(p.row[column], p.columns[column].TypeName)
}

// Preview checks a change set and shows what it would do, from the rows as they
// were read. It does not talk to the server.
func (s *Session) Preview(set ChangeSet) (*Review, error) {
	plans, err := s.plan(set, nil)
	if err != nil {
		return nil, err
	}
	return review(plans), nil
}

func review(plans []planned) *Review {
	out := &Review{Tables: []ReviewTable{}, Changes: make([]ReviewChange, 0, len(plans))}
	tables := map[string]int{}
	statements := make([]string, 0, len(plans))
	for i := range plans {
		p := &plans[i]
		at, ok := tables[p.info.name]
		if !ok {
			at = len(out.Tables)
			tables[p.info.name] = at
			out.Tables = append(out.Tables, ReviewTable{Table: p.info.name})
		}
		if p.Kind == ChangeDelete {
			out.Tables[at].Deletes++
		} else {
			out.Tables[at].Updates++
		}
		out.Changes = append(out.Changes, p.review())
		statements = append(statements, p.sql())
	}
	out.SQL = strings.Join(statements, "\n\n")
	if len(statements) > 1 {
		out.SQL = "BEGIN;\n\n" + out.SQL + "\n\nCOMMIT;"
	}
	return out
}

func (p *planned) review() ReviewChange {
	out := ReviewChange{Index: p.index, Kind: p.Kind, Table: p.info.name, Key: []ReviewCell{}, Cells: []ReviewCell{}}
	before := func(column int) ReviewCell {
		cell := ReviewCell{Column: p.info.columns[column].plain}
		if v := p.row[column]; v != nil {
			// Not plain, which drops the mark of a bytea that was cut.
			text := plain(v, "")
			if s, ok := v.(string); ok {
				text = s
			}
			cell.Before = &text
		}
		return cell
	}
	for _, k := range p.info.key {
		out.Key = append(out.Key, before(k))
	}
	if p.Kind == ChangeDelete {
		for i, c := range p.info.columns {
			if c.attnum > 0 {
				out.Cells = append(out.Cells, before(i))
			}
		}
		return out
	}
	for _, c := range p.Set {
		cell := before(c.Column)
		cell.After = c.Value
		out.Cells = append(out.Cells, cell)
	}
	return out
}

// sql writes the change as a statement to read, with its values in it.
func (p *planned) sql() string {
	where := make([]string, 0, len(p.info.key)+len(p.Set))
	for _, k := range p.info.key {
		where = append(where, p.info.columns[k].name+" = "+p.literal(k, p.row[k]))
	}
	if p.Kind == ChangeDelete {
		return "DELETE FROM " + p.info.name + "\nWHERE " + strings.Join(where, " AND ") + ";"
	}

	sets := make([]string, 0, len(p.Set))
	for _, c := range p.Set {
		name := p.info.columns[c.Column].name
		if c.Value == nil {
			sets = append(sets, name+" = NULL")
		} else {
			sets = append(sets, name+" = "+p.literal(c.Column, *c.Value))
		}
		switch {
		case p.row[c.Column] == nil:
			where = append(where, name+" IS NULL")
		case keyTypes[p.columns[c.Column].TypeName]:
			where = append(where, name+" = "+p.literal(c.Column, p.row[c.Column]))
		}
	}
	return "UPDATE " + p.info.name + "\nSET " + strings.Join(sets, ", ") + "\nWHERE " + strings.Join(where, " AND ") + ";"
}

func (p *planned) literal(column int, v any) string {
	typeName := p.columns[column].TypeName
	if text, ok := v.(string); ok {
		if typeName != "bytea" {
			// Numbers are bare; anything else, a wrong number too, is quoted.
			if kindOf(typeName) == sortNumber && json.Valid([]byte(text)) {
				return text
			}
			return "'" + strings.ReplaceAll(text, "'", "''") + "'"
		}
	}
	return literal(v, typeName)
}
