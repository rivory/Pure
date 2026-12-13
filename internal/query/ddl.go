package query

// changesSchema says whether a statement may change what the schema tree shows:
// which tables, views and columns there are, their comments, or who may read
// them. It errs towards yes, as the cost of a wrong yes is one more read of the
// schema: a DO block or a procedure may create anything, so they count.
func changesSchema(sql string) bool {
	t := tokens(sql)
	if len(t) == 0 {
		return false
	}
	if t[0].word == "EXPLAIN" {
		start, runs := explainTarget(t)
		if !runs || start >= len(t) {
			return false
		}
		t = t[start:]
	}
	switch t[0].word {
	case "CREATE", "ALTER", "DROP", "COMMENT", "GRANT", "REVOKE", "IMPORT", "SECURITY", "DO", "CALL":
		return true
	case "SELECT", "WITH":
		return selectsInto(t)
	}
	return false
}

// selectsInto finds SELECT ... INTO new_table, which creates the table. The INTO
// of INSERT and MERGE, which a WITH query can end with, is not one.
func selectsInto(t []token) bool {
	depth := t[0].depth
	for i := 1; i < len(t); i++ {
		if t[i].depth == depth && t[i].word == "INTO" &&
			t[i-1].word != "INSERT" && t[i-1].word != "MERGE" {
			return true
		}
	}
	return false
}
