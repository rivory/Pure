package query

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"pureSQL/internal/apperr"
)

// The whole of a result set as text for the clipboard. It is written here
// because the screen only holds the page it shows.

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

func (s *resultStore) copy(id, format, table string, column int, desc bool, spans []Span) (Copied, error) {
	rows, order, err := s.ordered(id, column, desc)
	if err != nil {
		return Copied{}, err
	}
	s.mu.Lock()
	var columns []Column
	if e := s.sets[id]; e != nil {
		columns = e.columns
	}
	s.mu.Unlock()
	if columns == nil {
		return Copied{}, discarded()
	}

	positions, err := picked(len(rows), spans)
	if err != nil {
		return Copied{}, err
	}
	out := Copied{Rows: len(positions)}
	row := func(i int) []any {
		if order != nil {
			return rows[order[positions[i]]]
		}
		return rows[positions[i]]
	}
	for at := range positions {
		for c, v := range row(at) {
			if _, cut := wholeBytea(v, columns[c].TypeName); cut {
				out.Cut++
			}
		}
	}

	var b strings.Builder
	switch format {
	case "csv":
		writeCSV(&b, columns, len(positions), row)
	case "json":
		writeJSON(&b, columns, len(positions), row)
	case "insert":
		writeInserts(&b, table, columns, len(positions), row)
	case "tsv":
		writeTSV(&b, columns, len(positions), row)
	default:
		return Copied{}, apperr.New(apperr.CodeValidation, "A result is copied as csv, json, insert or tsv.")
	}
	out.Text = b.String()
	return out, nil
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

// writeTSV writes rows as a spreadsheet pastes them: no header, a tab between
// the values, and quotes around those that hold one, or a line break.
func writeTSV(b *strings.Builder, columns []Column, n int, row func(int) []any) {
	for at := range n {
		if at > 0 {
			b.WriteByte('\n')
		}
		for i, v := range row(at) {
			if i > 0 {
				b.WriteByte('\t')
			}
			s := "NULL"
			if v != nil {
				s = plain(v, columns[i].TypeName)
			}
			if strings.ContainsAny(s, "\t\r\n") {
				s = `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
			}
			b.WriteString(s)
		}
	}
}

// writeCSV writes NULL as nothing and the empty string as "", as COPY does.
func writeCSV(b *strings.Builder, columns []Column, n int, row func(int) []any) {
	field := func(s string) {
		if s == "" || strings.ContainsAny(s, ",\"\r\n") || strings.TrimSpace(s) != s {
			s = `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
		}
		b.WriteString(s)
	}
	for i, c := range columns {
		if i > 0 {
			b.WriteByte(',')
		}
		field(c.Name)
	}
	b.WriteByte('\n')
	for at := range n {
		for i, v := range row(at) {
			if i > 0 {
				b.WriteByte(',')
			}
			if v != nil {
				field(plain(v, columns[i].TypeName))
			}
		}
		b.WriteByte('\n')
	}
}

// writeJSON writes a list of objects, with the keys in the order of the columns.
// Numbers and JSON columns keep the digits and the shape the server sent.
func writeJSON(b *strings.Builder, columns []Column, n int, row func(int) []any) {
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

	b.WriteString("[")
	for at := range n {
		if at > 0 {
			b.WriteByte(',')
		}
		b.WriteString("\n  {")
		for i, v := range row(at) {
			if i > 0 {
				b.WriteString(", ")
			}
			b.WriteString(keys[i])
			b.WriteString(": ")
			b.WriteString(jsonValue(v, columns[i].TypeName))
		}
		b.WriteByte('}')
	}
	b.WriteString("\n]\n")
}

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

// writeInserts writes one statement for each row.
func writeInserts(b *strings.Builder, table string, columns []Column, n int, row func(int) []any) {
	if table == "" {
		table = "table_name"
	}
	names := make([]string, len(columns))
	for i, c := range columns {
		names[i] = pgx.Identifier{c.Name}.Sanitize()
	}
	head := fmt.Sprintf("INSERT INTO %s (%s) VALUES (", table, strings.Join(names, ", "))
	for at := range n {
		b.WriteString(head)
		for i, v := range row(at) {
			if i > 0 {
				b.WriteString(", ")
			}
			b.WriteString(literal(v, columns[i].TypeName))
		}
		b.WriteString(");\n")
	}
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
