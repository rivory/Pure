package query

import "strings"

// refusesCopy reports whether the statement is COPY .. FROM STDIN or
// COPY .. TO STDOUT. These switch the connection to a stream of data that the
// engine does not drive, so a run that held one would wait forever. COPY to or
// from a server file is an ordinary statement and is allowed.
func refusesCopy(sql string) bool {
	words := topLevelWords(sql)
	if len(words) == 0 || words[0] != "COPY" {
		return false
	}
	for _, w := range words[1:] {
		if w == "STDIN" || w == "STDOUT" {
			return true
		}
	}
	return false
}

// topLevelWords returns the words of a statement in upper case, without the ones
// inside strings, quoted names, dollar quotes and comments.
func topLevelWords(sql string) []string {
	var words []string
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
			i = skipQuoted(sql, i, '"', false)
		case c == '$':
			if tag, ok := dollarTag(sql, i); ok && !prevIsIdent(sql, i) {
				i = skipDollar(sql, i, tag)
			} else {
				i++
			}
		case isIdentStart(c):
			j := i
			for j < n && isIdentPart(sql[j]) {
				j++
			}
			words = append(words, strings.ToUpper(sql[i:j]))
			i = j
		default:
			i++
		}
	}
	return words
}
