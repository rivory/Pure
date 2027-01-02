package query

import "regexp"

// secretLiteral matches the value after the keyword PASSWORD, as in CREATE ROLE: a
// quoted string, or a dollar quoted one.
var secretLiteral = regexp.MustCompile(`(?is)(\bpassword\b\s*)(E?'(?:[^'\\]|\\.|'')*'|\$\w*\$.*?\$\w*\$)`)

// secretSetting matches password=... inside a connection string, which is itself in
// quotes: a quote in it is written twice.
var secretSetting = regexp.MustCompile(`(?i)(\bpassword=)(''[^']*''|[^\s'"]+)`)

// MaskSecrets hides the passwords written in a script, before it is kept. It
// finds the usual ways of writing one (CREATE ROLE ... PASSWORD, a connection
// string). The values of a table are kept as they are, whatever its columns are
// called: PostgreSQL does not say that one is secret, and a name proves nothing.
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
