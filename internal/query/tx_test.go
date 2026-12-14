package query

import "testing"

func TestResultCountsTheStatementsOfTheTransaction(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()

	for _, c := range []struct {
		sql     string
		want    int
		started bool
	}{
		{"select 1", 0, false},
		{"begin", 0, true},
		{"select 1; select 2", 2, true},
		// Undoing to a savepoint goes on in the same transaction.
		{"savepoint a; rollback to savepoint a", 4, true},
		{"commit and chain", 0, true},
		{"select 1", 1, true},
		// The failed statement is not counted, and the count stays.
		{"select 1/0", 1, true},
		{"rollback", 0, false},
		{"select 1; begin; select 2", 1, true},
		{"commit", 0, false},
	} {
		res := run(t, s, c.sql)
		if res.TxStatements != c.want || (res.TxStartedAt > 0) != c.started {
			t.Errorf("%q: %d statements, started %v, want %d, %v", c.sql, res.TxStatements, res.TxStartedAt > 0, c.want, c.started)
		}
	}
}
