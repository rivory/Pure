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

	if _, err := s.DeleteSaved(ctx, q.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveQuery(ctx, q); !errors.Is(err, ErrNoSavedQuery) {
		t.Errorf("changing a deleted one: %v", err)
	}
}

// twoSaved is a store with two connections, and "Orders" and "Users" saved for
// the first.
func twoSaved(t *testing.T) (s *Store, orders, users SavedQuery) {
	t.Helper()
	s = openTemp(t)
	for _, id := range []string{"a", "b"} {
		if err := s.SaveConnection(context.Background(), Connection{ID: id}); err != nil {
			t.Fatal(err)
		}
	}
	return s, mustSave(t, s, "a", "Orders"), mustSave(t, s, "a", "Users")
}

func mustSave(t *testing.T, s *Store, connection, name string) SavedQuery {
	t.Helper()
	q, err := s.SaveQuery(context.Background(), SavedQuery{ConnectionID: connection, Name: name, SQL: "select '" + name + "'"})
	if err != nil {
		t.Fatal(err)
	}
	return q
}

func TestRenameSaved(t *testing.T) {
	s, orders, _ := twoSaved(t)
	ctx := context.Background()
	mustSave(t, s, "b", "Elsewhere")

	if err := s.RenameSaved(ctx, orders.ID, "users"); !errors.Is(err, ErrNameTaken) {
		t.Errorf("a name in use: %v", err)
	}
	if err := s.RenameSaved(ctx, 99, "x"); !errors.Is(err, ErrNoSavedQuery) {
		t.Errorf("one that is not there: %v", err)
	}
	// Its own name in other letters, then one that another connection uses.
	for _, name := range []string{"ORDERS", "Elsewhere"} {
		if err := s.RenameSaved(ctx, orders.ID, name); err != nil {
			t.Errorf("to %s: %v", name, err)
		}
	}

	orders.Name = "Elsewhere"
	if got, err := s.SearchSaved(ctx, "a", "elsewhere", 10); err != nil || len(got) != 1 || got[0] != orders {
		t.Errorf("after: %+v, %v", got, err)
	}
	// A tab that has the new name saves over it.
	if got, err := s.SaveQuery(ctx, orders); err != nil || got.SavedAt < orders.SavedAt {
		t.Errorf("save in place: %+v, %v", got, err)
	}
}

func TestRestoreSaved(t *testing.T) {
	s, orders, users := twoSaved(t)
	ctx := context.Background()

	if d, err := s.DeleteSaved(ctx, 99); err != nil || d != (DeletedQuery{}) {
		t.Errorf("deleting nothing: %+v, %v", d, err)
	}

	deleted, err := s.DeleteSaved(ctx, orders.ID)
	if err != nil || deleted.Query != orders || deleted.Origin != "user" || deleted.CreatedAt == "" {
		t.Fatalf("delete: %+v, %v", deleted, err)
	}
	if got, err := s.RestoreSaved(ctx, deleted); err != nil || got != orders {
		t.Fatalf("restore: %+v, %v", got, err)
	}
	if again, _ := s.DeleteSaved(ctx, orders.ID); again != deleted {
		t.Errorf("came back as %+v, was %+v", again, deleted)
	}

	// Its name was taken meanwhile, until that one is renamed.
	taker := mustSave(t, s, "a", "orders")
	if _, err := s.RestoreSaved(ctx, deleted); !errors.Is(err, ErrNameTaken) {
		t.Errorf("name in use: %v", err)
	}
	if err := s.RenameSaved(ctx, taker.ID, "Other"); err != nil {
		t.Fatal(err)
	}
	if got, err := s.RestoreSaved(ctx, deleted); err != nil || got != orders {
		t.Errorf("once it is free: %+v, %v", got, err)
	}

	// SQLite gives the highest ID again: the newer query keeps it.
	last, err := s.DeleteSaved(ctx, taker.ID)
	if err != nil {
		t.Fatal(err)
	}
	newer := mustSave(t, s, "a", "Newer")
	if newer.ID != taker.ID {
		t.Fatalf("the ID was not used again: %d, %d", newer.ID, taker.ID)
	}
	if got, err := s.RestoreSaved(ctx, last); err != nil || got.ID == newer.ID || got.ID == 0 || got.Name != "Other" {
		t.Errorf("ID in use: %+v, %v", got, err)
	}
	if got, _ := s.SearchSaved(ctx, "a", "", 10); len(got) != 4 {
		t.Errorf("all four are there: %+v", got)
	}

	// Its connection is gone.
	deleted, _ = s.DeleteSaved(ctx, users.ID)
	if err := s.DeleteConnection(ctx, "a"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RestoreSaved(ctx, deleted); !errors.Is(err, ErrNoConnection) {
		t.Errorf("no connection: %v", err)
	}
}
