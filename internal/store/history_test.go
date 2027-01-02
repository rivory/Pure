package store

import (
	"context"
	"fmt"
	"testing"
)

func TestHistory(t *testing.T) {
	s := openTemp(t)
	ctx := context.Background()
	for _, id := range []string{"a", "b"} {
		if err := s.SaveConnection(ctx, Connection{ID: id}); err != nil {
			t.Fatal(err)
		}
	}
	add := func(conn, sql, failure string) {
		t.Helper()
		if err := s.AddHistory(ctx, HistoryEntry{ConnectionID: conn, SQL: sql, StartedAt: 1000, Rows: 3, Error: failure}); err != nil {
			t.Fatal(err)
		}
	}
	add("a", "select 100 from t", "")
	add("a", "SELECT * FROM Users", "boom")
	add("b", "select 2", "")
	add("a", "select 100 from t", "")

	list := func(needle string) []string {
		t.Helper()
		got, err := s.SearchHistory(ctx, "a", needle, 0, 10)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, e := range got {
			out = append(out, fmt.Sprintf("%s|%d|%d|%s", e.SQL, e.StartedAt, e.Rows, e.Error))
		}
		return out
	}
	want := "[select 100 from t|1000|3| SELECT * FROM Users|1000|3|boom]"
	if got := fmt.Sprint(list("")); got != want {
		t.Errorf("all = %s, want %s", got, want)
	}
	if got := list("users"); len(got) != 1 {
		t.Errorf("users = %v", got)
	}
	// % is a character like any other.
	if got := list("1%t"); len(got) != 0 {
		t.Errorf("wildcard = %v", got)
	}

	// The page after the newest one.
	first, _ := s.SearchHistory(ctx, "a", "", 0, 1)
	if got, err := s.SearchHistory(ctx, "a", "", first[0].ID, 10); err != nil || len(got) != 1 || got[0].SQL != "SELECT * FROM Users" {
		t.Errorf("second page = %+v, %v", got, err)
	}

	for i := range MaxHistory + 5 {
		add("b", fmt.Sprint("select ", i+10), "")
	}
	var kept int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM query_history WHERE connection_id = 'b'").Scan(&kept); err != nil {
		t.Fatal(err)
	}
	if kept != MaxHistory {
		t.Errorf("kept %d, want %d", kept, MaxHistory)
	}
}
