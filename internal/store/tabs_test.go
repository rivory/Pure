package store

import (
	"context"
	"path/filepath"
	"slices"
	"testing"

	"pureSQL/internal/model"
)

func TestTabsAreReplacedAndKeepTheirOrder(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "x.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}

	if got, err := s.ListTabs(ctx); err != nil || got == nil || len(got) != 0 {
		t.Fatalf("no tabs saved yet: %#v, %v", got, err)
	}

	first := []model.Tab{{ID: "1", Title: "Query 1", QueryText: "old"}}
	tabs := []model.Tab{
		{ID: "3", Title: "orders", Database: "shop", ConnectionID: "no-such-connection", QueryText: "select 'é';\n", TxOpen: true},
		{ID: "1", Title: "Query 1", Active: true},
	}
	for _, list := range [][]model.Tab{first, tabs} {
		if err := s.ReplaceTabs(ctx, list); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	got, err := s.ListTabs(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, tabs) {
		t.Errorf("tabs = %+v, want %+v", got, tabs)
	}

	// A list that cannot be saved leaves the saved one.
	if err := s.ReplaceTabs(ctx, []model.Tab{{ID: "9"}, {ID: "9"}}); err == nil {
		t.Fatal("two tabs with one id were accepted")
	}
	if got, _ := s.ListTabs(ctx); !slices.Equal(got, tabs) {
		t.Errorf("after a failed save: %+v", got)
	}
}
