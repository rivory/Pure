package query

import (
	"encoding/json"
	"fmt"
	"io"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"pureSQL/internal/apperr"
)

// A result set as text, for the clipboard and for files (see export_file.go). It
// is written here because the screen only holds the page it shows.

// Span is a run of rows, To included, numbered in the order asked for.
type Span struct {
	From int `json:"from"`
	To   int `json:"to"`
}

// picked lists the rows the spans name, all of them when there is none.
func picked(total int, spans []Span) ([]int, error) {
	if len(spans) == 0 {
		spans = []Span{{From: 0, To: total - 1}}
	}
	rows := []int{}
	next := 0
	for _, s := range spans {
		// In order and apart, so no row is written twice.
		if total > 0 && (s.From < next || s.To < s.From || s.To >= total) {
			return nil, apperr.New(apperr.CodeValidation, "Those rows are not in the result.")
		}
		for at := s.From; at <= s.To; at++ {
			rows = append(rows, at)
		}
		next = s.To + 1
	}
	return rows, nil
}

// Copied is a result written as text.
type Copied struct {
	Text string `json:"text"`
	Rows int    `json:"rows"`
	// Cut counts the bytea values too long to have been kept whole.
	Cut int `json:"cut"`
}

// chosen is the rows of a result set to write, in the order asked for.
type chosen struct {
	columns   []Column
	rows      [][]any
	order     []int // nil for the order they were read in
	positions []int
}

func (c chosen) len() int { return len(c.positions) }

func (c chosen) row(i int) []any {
	at := c.positions[i]
	if c.order != nil {
		at = c.order[at]
	}
	return c.rows[at]
}

func (s *resultStore) choose(id string, column int, desc bool, spans []Span) (chosen, error) {
	rows, order, err := s.ordered(id, column, desc)
	if err != nil {
		return chosen{}, err
	}
	s.mu.Lock()
	var columns []Column
	if e := s.sets[id]; e != nil {
		columns = e.columns
	}
	s.mu.Unlock()
	if columns == nil {
		return chosen{}, discarded()
	}
	positions, err := picked(len(rows), spans)
	if err != nil {
		return chosen{}, err
	}
	return chosen{columns: columns, rows: rows, order: order, positions: positions}, nil
}

func (s *resultStore) copy(id, format, table string, column int, desc bool, spans []Span) (Copied, error) {
	c, err := s.choose(id, column, desc, spans)
	if err != nil {
		return Copied{}, err
	}

	var b strings.Builder
	enc, err := newEncoder(&textWriter{w: &b}, format, c.columns, encoding{table: table, header: true})
	if err != nil {
		return Copied{}, err
	}
	out := Copied{Rows: c.len()}
	enc.begin()
	for i := range c.len() {
		row := c.row(i)
		out.Cut += cutValues(row, c.columns)
		enc.row(row)
	}
	enc.end()
	out.Text = b.String()
	return out, nil
}

// textWriter counts what it writes, and stops at the first error, which it
// keeps: the encoders need not look at each write.
type textWriter struct {
	w     io.Writer
	bytes int64
	err   error
}

func (t *textWriter) put(s string) {
	if t.err != nil {
		return
	}
	n, err := io.WriteString(t.w, s)
	t.bytes += int64(n)
	t.err = err
}

// encoder writes a result as text, a row at a time.
type encoder interface {
	begin()
	row(values []any)
	end()
}

// encoding is what the formats let the user choose.
type encoding struct {
	// table is the name the INSERTs write to, as SQL.
	table string
	// header and nullWord are for CSV: the names of the columns first, and NULL
	// as that word and not as nothing.
	header, nullWord bool
}

func newEncoder(w *textWriter, format string, columns []Column, how encoding) (encoder, error) {
	switch format {
	case "csv":
		return &csvEncoder{w: w, columns: columns, how: how}, nil
	case "json":
		return &jsonEncoder{w: w, columns: columns, keys: jsonKeys(columns)}, nil
	case "insert":
		return &insertEncoder{w: w, columns: columns, head: insertHead(how.table, columns)}, nil
	case "tsv":
		return &tsvEncoder{w: w, columns: columns}, nil
	}
	return nil, apperr.New(apperr.CodeValidation, "A result is written as csv, json, insert or tsv.")
}

// cutValues counts the bytea values of a row too long to have been kept whole.
func cutValues(row []any, columns []Column) int {
	n := 0
	for i, v := range row {
		switch columns[i].TypeName {
		case "bytea":
			if _, cut := wholeBytea(v, "bytea"); cut {
				n++
			}
		case "_bytea":
			n += cutInList(v)
		}
	}
	return n
}

func cutInList(v any) int {
	list, ok := v.([]any)
	if !ok {
		if _, cut := wholeBytea(v, "bytea"); cut {
			return 1
		}
		return 0
	}
	n := 0
	for _, e := range list {
		n += cutInList(e)
	}
	return n
}

// wholeBytea drops the size that follows a cut value, and says it was cut.
func wholeBytea(v any, typeName string) (any, bool) {
	s, ok := v.(string)
	if !ok || typeName != "bytea" {
		return v, false
	}
	hex, _, cut := strings.Cut(s, "…")
	return hex, cut
}

// plain is a value as PostgreSQL writes it: what CSV and the INSERTs carry.
func plain(v any, typeName string) string {
	v, _ = wholeBytea(v, typeName)
	// A JSON list arrives as a list, and must not be written as an array.
	if typeName == "json" || typeName == "jsonb" {
		if s, ok := v.(string); ok {
			return s
		}
		return jsonText(v)
	}
	if list, ok := v.([]any); ok {
		return arrayLiteral(list)
	}
	return searchText(v)
}

func arrayLiteral(list []any) string {
	parts := make([]string, len(list))
	for i, e := range list {
		switch x := e.(type) {
		case nil:
			parts[i] = "NULL"
		case []any:
			parts[i] = arrayLiteral(x)
		default:
			s := searchText(x)
			if s == "" || strings.EqualFold(s, "null") || strings.ContainsAny(s, " \t\n{},\"\\") {
				s = `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s) + `"`
			}
			parts[i] = s
		}
	}
	return "{" + strings.Join(parts, ",") + "}"
}

// tsvEncoder writes rows as a spreadsheet pastes them: no header, a tab between
// the values, and quotes around those that hold one, or a line break.
type tsvEncoder struct {
	w       *textWriter
	columns []Column
	started bool
}

func (e *tsvEncoder) begin() {}
func (e *tsvEncoder) end()   {}

func (e *tsvEncoder) row(values []any) {
	if e.started {
		e.w.put("\n")
	}
	e.started = true
	for i, v := range values {
		if i > 0 {
			e.w.put("\t")
		}
		s := "NULL"
		if v != nil {
			s = plain(v, e.columns[i].TypeName)
		}
		if strings.ContainsAny(s, "\t\r\n") {
			s = quoteCSV(s)
		}
		e.w.put(s)
	}
}

// csvEncoder writes NULL as nothing and the empty string as "", as COPY does. A
// text that starts like a formula is written as it is: changing it would change
// the data for every program that is not a spreadsheet.
type csvEncoder struct {
	w       *textWriter
	columns []Column
	how     encoding
}

func quoteCSV(s string) string { return `"` + strings.ReplaceAll(s, `"`, `""`) + `"` }

func (e *csvEncoder) field(s string) {
	if s == "" || strings.ContainsAny(s, ",\"\r\n") || strings.TrimSpace(s) != s || e.how.nullWord && s == "NULL" {
		s = quoteCSV(s)
	}
	e.w.put(s)
}

func (e *csvEncoder) begin() {
	if !e.how.header {
		return
	}
	for i, c := range e.columns {
		if i > 0 {
			e.w.put(",")
		}
		e.field(c.Name)
	}
	e.w.put("\n")
}

func (e *csvEncoder) row(values []any) {
	for i, v := range values {
		if i > 0 {
			e.w.put(",")
		}
		switch {
		case v != nil:
			e.field(plain(v, e.columns[i].TypeName))
		case e.how.nullWord:
			e.w.put("NULL")
		}
	}
	e.w.put("\n")
}

func (e *csvEncoder) end() {}

// jsonEncoder writes a list of objects, with the keys in the order of the
// columns. Numbers and JSON columns keep the digits and the shape the server
// sent.
type jsonEncoder struct {
	w       *textWriter
	columns []Column
	keys    []string
	started bool
}

func jsonKeys(columns []Column) []string {
	keys := make([]string, len(columns))
	seen := map[string]int{}
	for i, c := range columns {
		name := c.Name
		// Two columns of one name would be one key.
		if seen[c.Name]++; seen[c.Name] > 1 {
			name += "_" + strconv.Itoa(seen[c.Name])
		}
		keys[i] = jsonText(name)
	}
	return keys
}

func (e *jsonEncoder) begin() { e.w.put("[") }

func (e *jsonEncoder) row(values []any) {
	if e.started {
		e.w.put(",")
	}
	e.started = true
	e.w.put("\n  {")
	for i, v := range values {
		if i > 0 {
			e.w.put(", ")
		}
		e.w.put(e.keys[i])
		e.w.put(": ")
		e.w.put(jsonValue(v, e.columns[i].TypeName))
	}
	e.w.put("}")
}

func (e *jsonEncoder) end() { e.w.put("\n]\n") }

func jsonValue(v any, typeName string) string {
	v, _ = wholeBytea(v, typeName)
	if s, ok := v.(string); ok {
		switch typeName {
		case "json", "jsonb", "numeric", "int8", "float4", "float8":
			// Already JSON; NaN and Infinity are not, and stay text.
			if json.Valid([]byte(s)) {
				return s
			}
		}
	}
	return jsonText(v)
}

// insertEncoder writes one statement for each row.
type insertEncoder struct {
	w       *textWriter
	columns []Column
	head    string
}

func insertHead(table string, columns []Column) string {
	if table == "" {
		table = "table_name"
	}
	names := make([]string, len(columns))
	for i, c := range columns {
		names[i] = pgx.Identifier{c.Name}.Sanitize()
	}
	return fmt.Sprintf("INSERT INTO %s (%s) VALUES (", table, strings.Join(names, ", "))
}

func (e *insertEncoder) begin() {}
func (e *insertEncoder) end()   {}

func (e *insertEncoder) row(values []any) {
	e.w.put(e.head)
	for i, v := range values {
		if i > 0 {
			e.w.put(", ")
		}
		e.w.put(literal(v, e.columns[i].TypeName))
	}
	e.w.put(");\n")
}

// literal is a value as SQL writes it, with standard_conforming_strings on.
func literal(v any, typeName string) string {
	switch x := v.(type) {
	case nil:
		return "NULL"
	case bool, int64, float64:
		return searchText(x)
	}
	s := plain(v, typeName)
	if typeName == "numeric" || typeName == "int8" {
		if json.Valid([]byte(s)) {
			return s
		}
	}
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}
