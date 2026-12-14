package store

import (
	"context"
	"errors"
	"testing"
)

func TestSavedQueries(t *testing.T) {
	s := openTemp(t)
	ctx := context.Background()
	for _, id := range []string{"a", "b"} {
		if err := s.SaveConnection(ctx, Connection{ID: id}); err != nil {
			t.Fatal(err)
		}
	}

	q, err := s.SaveQuery(ctx, SavedQuery{ConnectionID: "a", Name: "Orders", SQL: "select 1"})
	if err != nil || q.ID == 0 {
		t.Fatalf("add: %+v, %v", q, err)
	}
	if _, err := s.SaveQuery(ctx, SavedQuery{ConnectionID: "a", Name: "orders", SQL: "x"}); !errors.Is(err, ErrNameTaken) {
		t.Errorf("same name: %v", err)
	}
	if _, err := s.SaveQuery(ctx, SavedQuery{ConnectionID: "b", Name: "Orders", SQL: "x"}); err != nil {
		t.Errorf("same name, another connection: %v", err)
	}

	q.SQL = "select 2"
	if _, err := s.SaveQuery(ctx, q); err != nil {
		t.Fatal(err)
	}
	got, err := s.SearchSaved(ctx, "a", "ord", 10)
	if err != nil || len(got) != 1 || got[0].SQL != "select 2" {
		t.Errorf("by name: %+v, %v", got, err)
	}
	if got, _ := s.SearchSaved(ctx, "a", "select 2", 10); len(got) != 1 {
		t.Errorf("by sql: %+v", got)
	}

	if err := s.DeleteSaved(ctx, q.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveQuery(ctx, q); !errors.Is(err, ErrNoSavedQuery) {
		t.Errorf("changing a deleted one: %v", err)
	}
}
