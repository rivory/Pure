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
	lexSymbol                // one byte: a digit, an operator, a bracket
)

type lexeme struct {
	kind  lexKind
	text  string
	depth int // brackets open around it; a bracket has the depth outside it
}

func (l lexeme) is(symbol string) bool { return l.kind == lexSymbol && l.text == symbol }
func (l lexeme) name() bool            { return l.kind == lexWord || l.kind == lexQuoted }

// lex splits a statement into everything but white space and comments. Unlike
// tokens it keeps the quoted names, the strings and the symbols.
func lex(sql string) []lexeme {
	var out []lexeme
	depth := 0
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
			i = skipQuoted(sql, i, '\'', escapedString(sql, i))
			out = append(out, lexeme{lexString, "", depth})
		case c == '"':
			i = skipQuoted(sql, i, '"', false)
			out = append(out, lexeme{lexQuoted, "", depth})
		case c == '$':
			if tag, ok := dollarTag(sql, i); ok && !prevIsIdent(sql, i) {
				i = skipDollar(sql, i, tag)
				out = append(out, lexeme{lexString, "", depth})
			} else {
				i++
				out = append(out, lexeme{lexSymbol, "$", depth})
			}
		case isIdentStart(c):
			j := i
			for j < len(sql) && (isIdentPart(sql[j]) || sql[j] == '$') {
				j++
			}
			out = append(out, lexeme{lexWord, strings.ToUpper(sql[i:j]), depth})
			i = j
		default:
			if c == ')' || c == ']' {
				depth = max(depth-1, 0)
			}
			out = append(out, lexeme{lexSymbol, string(c), depth})
			if c == '(' || c == '[' {
				depth++
			}
			i++
		}
	}
	return out
}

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
	all := lex(sql)
	if len(all) == 0 || all[0].kind != lexWord || all[0].text != "SELECT" {
		return false
	}

	from := -1
	for i, l := range all {
		if l.depth != 0 || l.kind != lexWord {
			continue
		}
		if notRows[l.text] {
			return false
		}
		if l.text == "FROM" {
			if from >= 0 {
				return false
			}
			from = i
		}
	}
	if from < 0 {
		return false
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
		return false
	}
	i++
	for at(i).is(".") {
		if !at(i + 1).name() {
			return false
		}
		i += 2
	}
	if at(i).is("*") {
		i++
	}
	if ends(i) {
		return true
	}
	if at(i).kind == lexWord && at(i).text == "AS" {
		i++
	}
	if !at(i).name() || ends(i) {
		return false
	}
	i++
	if at(i).is("(") {
		for i++; i < len(rest) && !(at(i).is(")") && at(i).depth == 0); i++ {
		}
		i++
	}
	return ends(i)
}
