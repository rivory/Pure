package query

import (
	"fmt"
	"strings"
)

// A Danger is a statement that changes or removes data in bulk. A script that
// holds one does not run until the user confirms (see Request.Confirmed).
type Danger struct {
	// Index is the position of the statement in the script, from 0.
	Index  int
	Reason string
}

// Dangers finds the statements of a script that need a confirmation: UPDATE or
// DELETE without WHERE, TRUNCATE and DROP.
//
// It reads the statement's own verb, so FOR UPDATE, ON CONFLICT DO UPDATE,
// ON DELETE CASCADE and GRANT UPDATE are not mistaken for one. It looks into the
// bodies of WITH queries, where a data-modifying statement can hide, and into
// EXPLAIN ANALYZE, which runs its statement. A WHERE inside a subquery does not
// count for the statement around it. Strings, comments and dollar-quoted bodies
// (a DO block) are not inspected: this is a safety net for typing mistakes, and
// does not claim to be a security boundary.
func Dangers(stmts []Statement) []Danger {
	var out []Danger
	for i, st := range stmts {
		for _, reason := range statementDangers(st.SQL) {
			out = append(out, Danger{Index: i, Reason: reason})
		}
	}
	return out
}

type token struct {
	word  string // upper case; "(", ")", "," and a quoted name (as `"`) are tokens too
	depth int    // parentheses open around it; a "(" has the depth outside it
}

// tokens splits a statement into words and parentheses, without what is inside
// strings, quoted names, dollar quotes and comments.
func tokens(sql string) []token {
	var out []token
	depth := 0
	i, n := 0, len(sql)
	for i < n {
		c := sql[i]
		switch {
		case c == '-' && i+1 < n && sql[i+1] == '-':
			i = skipLineComment(sql, i)
		case c == '/' && i+1 < n && sql[i+1] == '*':
			i = skipBlockComment(sql, i)
		case c == '\'':
			i = skipQuoted(sql, i, '\'', escapedString(sql, i))
		case c == '"':
			out = append(out, token{`"`, depth})
			i = skipQuoted(sql, i, '"', false)
		case c == '$':
			if tag, ok := dollarTag(sql, i); ok && !prevIsIdent(sql, i) {
				i = skipDollar(sql, i, tag)
			} else {
				i++
			}
		case c == '(':
			out = append(out, token{"(", depth})
			depth++
			i++
		case c == ')':
			if depth > 0 {
				depth--
			}
			out = append(out, token{")", depth})
			i++
		case c == ',':
			out = append(out, token{",", depth})
			i++
		case isIdentStart(c):
			j := i
			for j < n && isIdentPart(sql[j]) {
				j++
			}
			out = append(out, token{strings.ToUpper(sql[i:j]), depth})
			i = j
		default:
			i++
		}
	}
	return out
}

func statementDangers(sql string) []string {
	t := tokens(sql)
	if len(t) == 0 {
		return nil
	}
	start := 0
	if t[0].word == "EXPLAIN" {
		var runs bool
		start, runs = explainTarget(t)
		if !runs {
			return nil
		}
	}
	return rangeDangers(t, start, len(t))
}

// explainTarget returns where the explained statement starts, and whether
// EXPLAIN runs it (ANALYZE).
func explainTarget(t []token) (int, bool) {
	analyze := false
	i := 1
	if i < len(t) && t[i].word == "(" { // EXPLAIN (ANALYZE, VERBOSE) ...
		for ; i < len(t) && !(t[i].word == ")" && t[i].depth == 0); i++ {
			// The name of an option can be quoted: EXPLAIN ("analyze") runs too.
			if t[i].word == "ANALYZE" || t[i].word == "ANALYSE" || t[i].word == `"` {
				analyze = true
			}
		}
		i++
	}
	for ; i < len(t) && (t[i].word == "ANALYZE" || t[i].word == "ANALYSE" || t[i].word == "VERBOSE"); i++ {
		if t[i].word != "VERBOSE" {
			analyze = true
		}
	}
	return i, analyze
}

// rangeDangers checks the statement in t[lo:hi], whose own words are at the
// depth of t[lo].
func rangeDangers(t []token, lo, hi int) []string {
	if lo >= hi {
		return nil
	}
	depth := t[lo].depth
	var out []string

	if t[lo].word == "WITH" {
		// Each query of the WITH list is a "(" body at this depth; the
		// statement is what follows the last one.
		for i := lo + 1; i < hi; i++ {
			if t[i].word == "(" && t[i].depth == depth && isAsBefore(t, i) {
				end := matching(t, i, hi)
				out = append(out, rangeDangers(t, i+1, end)...)
				i = end
				// A comma means another query of the list; anything else is
				// the statement itself.
				if i+1 < hi && t[i+1].word != "," {
					return append(out, rangeDangers(t, i+1, hi)...)
				}
			}
		}
		return out
	}

	switch t[lo].word {
	case "TRUNCATE":
		out = append(out, "TRUNCATE removes every row of the table")
	case "DROP":
		out = append(out, "DROP removes the object for good")
	case "UPDATE", "DELETE":
		for i := lo; i < hi; i++ {
			if t[i].word == "WHERE" && t[i].depth == depth {
				return out
			}
		}
		out = append(out, t[lo].word+" without WHERE affects every row")
	}
	return out
}

// isAsBefore reports whether the "(" at i opens the body of a WITH query: AS,
// or AS [NOT] MATERIALIZED, comes right before it.
func isAsBefore(t []token, i int) bool {
	j := i - 1
	if j >= 0 && t[j].word == "MATERIALIZED" {
		j--
		if j >= 0 && t[j].word == "NOT" {
			j--
		}
	}
	return j >= 0 && t[j].word == "AS"
}

// matching returns the index of the ")" that closes the "(" at i.
func matching(t []token, i, hi int) int {
	for j := i + 1; j < hi; j++ {
		if t[j].word == ")" && t[j].depth == t[i].depth {
			return j
		}
	}
	return hi
}

// NotReads finds the statements of a script that are not clearly a read, for a
// production connection to ask about. Opening and ending a transaction are not
// asked about. Like Dangers it reads the words only: a function called by a
// SELECT can still write.
func NotReads(stmts []Statement) []Danger {
	var out []Danger
	for i, st := range stmts {
		if !isRead(tokens(st.SQL)) {
			out = append(out, Danger{Index: i, Reason: "is not a read, and this connection is production"})
		}
	}
	return out
}

func isRead(t []token) bool {
	if len(t) > 0 && t[0].word == "EXPLAIN" {
		start, runs := explainTarget(t)
		if !runs {
			return true
		}
		t = t[start:]
	}
	for len(t) > 0 && t[0].word == "(" { // (SELECT ...) UNION ...
		t = t[1:]
	}
	if len(t) == 0 {
		return true
	}
	switch t[0].word {
	case "SHOW", "BEGIN", "START", "COMMIT", "END", "ROLLBACK", "ABORT", "SAVEPOINT", "RELEASE":
		return true
	case "SELECT", "WITH", "VALUES", "TABLE":
		for i, tk := range t {
			switch tk.word {
			case "INTO", "INSERT", "DELETE", "MERGE":
				return false
			case "UPDATE":
				// FOR UPDATE and FOR NO KEY UPDATE only lock.
				if i == 0 || (t[i-1].word != "FOR" && t[i-1].word != "KEY") {
					return false
				}
			}
		}
		return true
	}
	return false
}

// confirmDetail is the lines of the CONFIRM_REQUIRED error.
func confirmDetail(dangers []Danger) string {
	lines := make([]string, len(dangers))
	for i, d := range dangers {
		lines[i] = fmt.Sprintf("Statement %d: %s", d.Index+1, d.Reason)
	}
	return strings.Join(lines, "\n")
}
