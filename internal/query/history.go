package query

import "regexp"

// secretLiteral matches the value after PASSWORD: a quoted string, or a dollar
// quoted one.
var secretLiteral = regexp.MustCompile(`(?is)(\bpassword\b\s*(?:=\s*)?)(E?'(?:[^'\\]|\\.|'')*'|\$\w*\$.*?\$\w*\$)`)

// secretSetting matches password=... inside a connection string.
var secretSetting = regexp.MustCompile(`(?i)(\bpassword=)('(?:[^']|'')*'|[^\s'"]+)`)

// secretName matches the name of a column that holds something secret: a value
// typed in a cell is not kept in the history under such a name.
var secretName = regexp.MustCompile(`(?i)pass(word|wd|phrase|code)|secret|token|api_?key|private_?key|credential`)

// MaskSecrets hides the passwords written in a script, before it is kept. It
// finds the usual ways of writing one (CREATE ROLE ... PASSWORD, a connection
// string); a password inserted into a table as data is not recognised.
func MaskSecrets(sql string) string {
	sql = secretLiteral.ReplaceAllString(sql, "${1}'***'")
	return secretSetting.ReplaceAllString(sql, "${1}***")
}

// OnlyTransactionControl says that a script only begins or ends transactions,
// as the Begin, Commit and Rollback buttons do.
func OnlyTransactionControl(sql string) bool {
	for _, st := range Split(sql) {
		t := tokens(st.SQL)
		if len(t) == 0 {
			continue
		}
		switch t[0].word {
		case "BEGIN", "START", "COMMIT", "END", "ROLLBACK", "ABORT", "SAVEPOINT", "RELEASE":
		default:
			return false
		}
	}
	return true
}
