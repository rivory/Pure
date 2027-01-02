package query

// Statement is one statement of a script: SQL is script[Start:End], without the
// semicolon that ended it and without the white space around it.
type Statement struct {
	SQL   string `json:"sql"`
	Start int    `json:"start"`
	End   int    `json:"end"`
}

// Split cuts a script at the semicolons that end a statement. A semicolon inside
// a string ('..', E'..'), a quoted name (".."), a dollar-quoted body ($tag$..$tag$)
// or a comment (-- .. and nested /* .. */) does not end one. A piece with only
// white space and comments is dropped, and an unterminated string or comment
// runs to the end of the script, as PostgreSQL would report it.
//
// The offsets are byte offsets in script, so an error position PostgreSQL gives
// inside a statement can be mapped back to the script.
func Split(script string) []Statement {
	var out []Statement
	i := 0
	n := len(script)

	// meaningful is whether the current piece holds anything but white space
	// and comments.
	meaningful := false
	first := -1 // offset of the first byte that is not white space

	flush := func(end int) {
		if meaningful {
			s, e := first, end
			for e > s && isSpace(script[e-1]) {
				e--
			}
			out = append(out, Statement{SQL: script[s:e], Start: s, End: e})
		}
		meaningful = false
		first = -1
	}
	touch := func(at int) {
		if first < 0 {
			first = at
		}
	}

	for i < n {
		c := script[i]
		switch {
		case isSpace(c):
			i++
		case c == ';':
			flush(i)
			i++
		case c == '-' && i+1 < n && script[i+1] == '-':
			touch(i)
			i = skipLineComment(script, i)
		case c == '/' && i+1 < n && script[i+1] == '*':
			touch(i)
			i = skipBlockComment(script, i)
		case c == '\'':
			touch(i)
			meaningful = true
			i = skipQuoted(script, i, '\'', escapedString(script, i))
		case c == '"':
			touch(i)
			meaningful = true
			i = skipQuoted(script, i, '"', false)
		case c == '$':
			touch(i)
			meaningful = true
			if tag, ok := dollarTag(script, i); ok && !prevIsIdent(script, i) {
				i = skipDollar(script, i, tag)
			} else {
				i++
			}
		default:
			touch(i)
			meaningful = true
			i++
		}
	}
	flush(n)
	return out
}

func isSpace(c byte) bool {
	return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v'
}

func isIdentStart(c byte) bool {
	return c == '_' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c >= 0x80
}

func isIdentPart(c byte) bool {
	return isIdentStart(c) || (c >= '0' && c <= '9')
}

// prevIsIdent reports whether the byte before i continues a name, as in a$b$:
// there the dollar signs belong to the name.
func prevIsIdent(s string, i int) bool {
	return i > 0 && (isIdentPart(s[i-1]) || s[i-1] == '$')
}

// escapedString reports whether the quote at i opens an E'..' string, where a
// backslash escapes the next byte.
func escapedString(s string, i int) bool {
	if i == 0 || (s[i-1] != 'e' && s[i-1] != 'E') {
		return false
	}
	return i < 2 || !isIdentPart(s[i-2])
}

// skipLineComment skips a -- .. comment. PostgreSQL ends one at a carriage return
// too: going on to the line feed would hide what the server runs from the checks.
func skipLineComment(s string, i int) int {
	for i < len(s) && s[i] != '\n' && s[i] != '\r' {
		i++
	}
	return i
}

// skipBlockComment skips a /* .. */ comment, which may nest.
func skipBlockComment(s string, i int) int {
	depth := 0
	for i < len(s) {
		switch {
		case s[i] == '/' && i+1 < len(s) && s[i+1] == '*':
			depth++
			i += 2
		case s[i] == '*' && i+1 < len(s) && s[i+1] == '/':
			depth--
			i += 2
			if depth == 0 {
				return i
			}
		default:
			i++
		}
	}
	return i
}

// skipQuoted skips a string or a quoted name that starts at i, where the quote
// is doubled to put one in. With backslash set, a backslash escapes a byte.
func skipQuoted(s string, i int, quote byte, backslash bool) int {
	i++
	for i < len(s) {
		switch {
		case backslash && s[i] == '\\':
			i += 2
		case s[i] == quote:
			if i+1 < len(s) && s[i+1] == quote {
				i += 2
				continue
			}
			return i + 1
		default:
			i++
		}
	}
	return len(s)
}

// dollarTag returns the opening tag ($$ or $name$) at i. A $1 parameter is not a
// tag.
func dollarTag(s string, i int) (string, bool) {
	j := i + 1
	if j < len(s) && isIdentStart(s[j]) {
		for j < len(s) && isIdentPart(s[j]) {
			j++
		}
	}
	if j < len(s) && s[j] == '$' {
		return s[i : j+1], true
	}
	return "", false
}

// skipDollar skips a dollar-quoted body that opens with tag at i.
func skipDollar(s string, i int, tag string) int {
	i += len(tag)
	for i < len(s) {
		if s[i] == '$' && len(s)-i >= len(tag) && s[i:i+len(tag)] == tag {
			return i + len(tag)
		}
		i++
	}
	return len(s)
}
