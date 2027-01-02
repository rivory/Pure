package query

import "slices"

// refusesCopy reports whether the statement is COPY .. FROM STDIN or
// COPY .. TO STDOUT. These switch the connection to a stream of data that the
// engine does not drive, so a run that held one would wait forever. COPY to or
// from a server file is an ordinary statement and is allowed.
func refusesCopy(sql string) bool {
	// A parenthesis or a quoted name before COPY does not hide it.
	words := slices.DeleteFunc(tokens(sql), func(t token) bool { return !isIdentStart(t.word[0]) })
	if len(words) == 0 || words[0].word != "COPY" {
		return false
	}
	return slices.ContainsFunc(words, func(t token) bool { return t.word == "STDIN" || t.word == "STDOUT" })
}
