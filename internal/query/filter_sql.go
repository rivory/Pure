package query

import (
	"regexp"
	"strings"

	"pureSQL/internal/apperr"
)

// Changing the WHERE of a statement the user wrote. A wrong cut would change what
// the query means without a word, so anything not recognised is refused.

const msgNotFilterable = "Only a plain SELECT from one table can be filtered here. Write the condition in the SQL."

// selectWhere is a SELECT from one table, and where its conditions are in sql.
type selectWhere struct {
	sql string
	// fromEnd is the end of the FROM clause, where a WHERE goes.
	fromEnd int
	// where is the start of the word WHERE; it means nothing without terms.
	where int
	// terms are the conditions that AND joins outside brackets. With an OR there
	// the whole WHERE is one.
	terms []span
	or    bool
	// renames is as in fromClause.
	renames bool
	// lower: the user writes the words of SQL in lower case.
	lower bool
}

// span is a part of a text, in bytes.
type span struct{ start, end int }

// number is how PostgreSQL writes one.
var number = regexp.MustCompile(`^(([0-9][0-9_]*\.?[0-9_]*|\.[0-9][0-9_]*)(E[+-]?[0-9][0-9_]*)?|0X[0-9A-F_]+|0O[0-7_]+|0B[01_]+)$`)

// parseWhere finds the conditions of a script that is one SELECT from one table.
func parseWhere(sql string) (*selectWhere, error) {
	refused := apperr.New(apperr.CodeValidation, msgNotFilterable)
	statements := Split(sql)
	if len(statements) != 1 {
		return nil, refused
	}
	// A quote that is not closed runs over the line break too.
	base, text := statements[0].Start, statements[0].SQL+"\n"
	all := lex(text)
	from, ok := oneTable(all)
	if !ok || all[len(all)-1].end == len(text) || !unambiguous(text, all) {
		return nil, refused
	}

	out := &selectWhere{
		sql: sql, fromEnd: base + all[from.after-1].end, renames: from.renames,
		lower: text[all[0].start] == 's',
	}
	if from.after == len(all) || all[from.after].text != "WHERE" {
		return out, nil
	}
	out.where = base + all[from.after].start

	// A term goes from lexeme first to the one before an AND.
	first := from.after + 1
	i, cases, betweens := first, 0, 0
	term := func() bool {
		if i == first || all[i-1].is(".") {
			return false
		}
		out.terms = append(out.terms, span{base + all[first].start, base + all[i-1].end})
		first = i + 1
		return true
	}
loop:
	for ; i < len(all); i++ {
		if all[i].depth != 0 || !keyword(all, i) {
			continue
		}
		switch word := all[i].text; {
		case word == "CASE":
			cases++
		case word == "END" && cases > 0:
			cases--
		case cases > 0:
			// The ANDs and ORs of a CASE are its own.
		case word == "BETWEEN":
			betweens++
		case word == "AND" && betweens > 0:
			betweens--
		case word == "AND":
			if !term() {
				return nil, refused
			}
		case word == "OR":
			out.or = true
		case word == "WHERE":
			return nil, refused
		case afterFrom[word]:
			break loop
		}
	}
	if !term() || cases > 0 || betweens > 0 {
		return nil, refused
	}
	if out.or {
		out.terms = []span{{out.terms[0].start, out.terms[len(out.terms)-1].end}}
	}
	return out, nil
}

// keyword reports whether the lexeme at i is a word and not the name of a column
// after a dot, which can be any word: t.and.
func keyword(all []lexeme, i int) bool {
	return all[i].kind == lexWord && (i == 0 || !all[i-1].is("."))
}

// unambiguous reports whether PostgreSQL reads the statement as lex does, whatever
// its version and settings: the brackets match, each string ends at the same
// quote with standard_conforming_strings off, and no word sticks to a number,
// which was allowed before version 15 (a = 1or b).
func unambiguous(sql string, all []lexeme) bool {
	var open []string
	for _, l := range all {
		switch {
		case l.is("("):
			open = append(open, ")")
		case l.is("["):
			open = append(open, "]")
		case l.is(")"), l.is("]"):
			if len(open) == 0 || open[len(open)-1] != l.text {
				return false
			}
			open = open[:len(open)-1]
		case l.kind == lexString && sql[l.start] == '\'':
			if skipQuoted(sql, l.start, '\'', true) != l.end {
				return false
			}
		case l.kind == lexNumber:
			if !number.MatchString(l.text) {
				return false
			}
		}
	}
	return len(open) == 0
}

// conditions are the terms as the user wrote them.
func (w *selectWhere) conditions() []string {
	out := make([]string, len(w.terms))
	for i, t := range w.terms {
		out[i] = w.sql[t.start:t.end]
	}
	return out
}

// word writes a word of SQL as the user does.
func (w *selectWhere) word(upper string) string {
	if w.lower {
		return strings.ToLower(upper)
	}
	return upper
}

// add returns the SQL with one more condition. One that is there already is not
// repeated.
func (w *selectWhere) add(condition string) string {
	if len(w.terms) == 0 {
		return splice(w.sql, w.fromEnd, w.fromEnd, " "+w.word("WHERE")+" "+condition)
	}
	for _, c := range w.conditions() {
		if c == condition {
			return w.sql
		}
	}
	first, last := w.terms[0].start, w.terms[len(w.terms)-1].end
	and := " " + w.word("AND") + " " + condition
	if w.or {
		return splice(w.sql, first, last, "("+w.sql[first:last]+")"+and)
	}
	return splice(w.sql, last, last, and)
}

// remove returns the SQL without the condition at index.
func (w *selectWhere) remove(index int) (string, error) {
	switch {
	case index < 0 || index >= len(w.terms):
		return "", invalid("That condition is not in the query.")
	case len(w.terms) == 1:
		return w.clear(), nil
	case index == 0:
		return splice(w.sql, w.terms[0].start, w.terms[1].start, ""), nil
	}
	return splice(w.sql, w.terms[index-1].end, w.terms[index].end, ""), nil
}

// clear returns the SQL without its WHERE.
func (w *selectWhere) clear() string {
	if len(w.terms) == 0 {
		return w.sql
	}
	start := w.where
	// Not over a comment: what follows would become a part of it.
	if strings.TrimSpace(w.sql[w.fromEnd:start]) == "" {
		start = w.fromEnd
	}
	return splice(w.sql, start, w.terms[len(w.terms)-1].end, "")
}

// splice puts text in place of sql[start:end]. What did not touch before does not
// after.
func splice(sql string, start, end int, text string) string {
	left, right := sql[:start]+text, sql[end:]
	if left != "" && right != "" && !isSpace(left[len(left)-1]) && !isSpace(right[0]) && right[0] != ';' {
		left += " "
	}
	return left + right
}
