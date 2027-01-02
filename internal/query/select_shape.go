package query

import "strings"

// Which SELECTs give rows that are the rows of one table. The server says which
// table a column comes from, but not that the table was read once: in a join of a
// table with itself every column has the same table. So the words of the statement
// are checked too, and anything not recognised is refused.

const (
	reasonNotOneRun = "Run this query on its own to edit its rows."
	reasonNotSimple = "Only the rows of a plain SELECT from one table can be edited."
)

type lexKind int

const (
	lexWord   lexKind = iota // text is in upper case
	lexQuoted                // "a name"
	lexString                // a string or a dollar-quoted body
	lexNumber                // with the letters that stick to it, in upper case
	lexSymbol                // one byte: an operator, a bracket
)

type lexeme struct {
	kind  lexKind
	text  string
	depth int // brackets open around it; a bracket has the depth outside it
	// It is sql[start:end].
	start, end int
}

func (l lexeme) is(symbol string) bool { return l.kind == lexSymbol && l.text == symbol }
func (l lexeme) name() bool            { return l.kind == lexWord || l.kind == lexQuoted }

// lex splits a statement into everything but white space and comments. Unlike
// tokens it keeps the quoted names, the strings and the symbols.
func lex(sql string) []lexeme {
	var out []lexeme
	depth := 0
	add := func(kind lexKind, text string, start, end int) int {
		out = append(out, lexeme{kind, text, depth, start, end})
		return end
	}
	for i := 0; i < len(sql); {
		c := sql[i]
		switch {
		case isSpace(c):
			i++
		case c == '-' && i+1 < len(sql) && sql[i+1] == '-':
			i = skipLineComment(sql, i)
		case c == '/' && i+1 < len(sql) && sql[i+1] == '*':
			i = skipBlockComment(sql, i)
		case c == '\'':
			i = add(lexString, "", i, skipQuoted(sql, i, '\'', escapedString(sql, i)))
		case c == '"':
			i = add(lexQuoted, "", i, skipQuoted(sql, i, '"', false))
		case c == '$':
			if tag, ok := dollarTag(sql, i); ok && !prevIsIdent(sql, i) {
				i = add(lexString, "", i, skipDollar(sql, i, tag))
			} else {
				i = add(lexSymbol, "$", i, i+1)
			}
		case isIdentStart(c):
			j := i
			for j < len(sql) && (isIdentPart(sql[j]) || sql[j] == '$') {
				j++
			}
			i = add(lexWord, strings.ToUpper(sql[i:j]), i, j)
		case isDigit(c) || c == '.' && i+1 < len(sql) && isDigit(sql[i+1]):
			j := i + 1
			for j < len(sql) && (isIdentPart(sql[j]) || sql[j] == '.' || isSign(sql[j]) && isExponent(sql[j-1])) {
				j++
			}
			i = add(lexNumber, strings.ToUpper(sql[i:j]), i, j)
		default:
			if c == ')' || c == ']' {
				depth = max(depth-1, 0)
			}
			i = add(lexSymbol, string(c), i, i+1)
			if c == '(' || c == '[' {
				depth++
			}
		}
	}
	return out
}

func isDigit(c byte) bool    { return c >= '0' && c <= '9' }
func isSign(c byte) bool     { return c == '+' || c == '-' }
func isExponent(c byte) bool { return c == 'e' || c == 'E' }

// notRows are the words that, outside brackets, make a row of the result
// something else than one row of the table.
var notRows = map[string]bool{
	"UNION": true, "INTERSECT": true, "EXCEPT": true, "JOIN": true,
	"GROUP": true, "HAVING": true, "DISTINCT": true, "WINDOW": true,
	"INTO": true, "WITH": true, "TABLESAMPLE": true,
	"LATERAL": true,
}

// afterFrom are the words that can follow the one table of FROM.
var afterFrom = map[string]bool{
	"WHERE": true, "ORDER": true, "LIMIT": true, "OFFSET": true, "FETCH": true, "FOR": true,
}

// readsOneTable reports whether the statement is a SELECT whose FROM is one
// table, named once.
func readsOneTable(sql string) bool {
	_, ok := oneTable(lex(sql))
	return ok
}

// fromClause is the FROM of a statement that reads one table.
type fromClause struct {
	// after is the index of the lexeme that follows it.
	after int
	// renames: it gives the columns other names, as in t AS x (a, b).
	renames bool
}

// oneTable finds the FROM of a SELECT from one table, named once. It is not ok
// for anything else.
func oneTable(all []lexeme) (found fromClause, ok bool) {
	if len(all) == 0 || all[0].kind != lexWord || all[0].text != "SELECT" {
		return found, false
	}

	from := -1
	for i, l := range all {
		if l.depth != 0 || l.kind != lexWord || inDistinctFrom(all, i) {
			continue
		}
		if notRows[l.text] {
			return found, false
		}
		if l.text == "FROM" {
			if from >= 0 {
				return found, false
			}
			from = i
		}
	}
	if from < 0 {
		return found, false
	}

	rest := all[from+1:]
	at := func(i int) lexeme {
		if i < len(rest) {
			return rest[i]
		}
		return lexeme{kind: lexSymbol, text: ""}
	}
	ends := func(i int) bool {
		return i >= len(rest) || at(i).kind == lexWord && afterFrom[at(i).text]
	}

	// [ONLY] name[.name[.name]] [*] [[AS] alias [(names)]]
	i := 0
	if at(0).kind == lexWord && at(0).text == "ONLY" {
		i++
	}
	if !at(i).name() || ends(i) {
		return found, false
	}
	i++
	for at(i).is(".") {
		if !at(i + 1).name() {
			return found, false
		}
		i += 2
	}
	if at(i).is("*") {
		i++
	}
	if ends(i) {
		return fromClause{after: from + 1 + i}, true
	}
	if at(i).kind == lexWord && at(i).text == "AS" {
		i++
	}
	if !at(i).name() || ends(i) {
		return found, false
	}
	i++
	renames := at(i).is("(")
	if renames {
		for i++; i < len(rest) && !(at(i).is(")") && at(i).depth == 0); i++ {
		}
		i++
	}
	return fromClause{after: from + 1 + i, renames: renames}, ends(i)
}

// inDistinctFrom reports whether the word at i is the DISTINCT or the FROM of the
// comparison IS [NOT] DISTINCT FROM.
func inDistinctFrom(all []lexeme, i int) bool {
	word := func(i int, text string) bool { return i >= 0 && all[i].kind == lexWord && all[i].text == text }
	if word(i, "FROM") {
		i--
	}
	return word(i, "DISTINCT") && (word(i-1, "IS") || word(i-1, "NOT") && word(i-2, "IS"))
}
