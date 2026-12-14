package query

import (
	"reflect"
	"testing"

	"pureSQL/internal/apperr"
)

func TestFindListsTheCellsInTheOrderOfTheRows(t *testing.T) {
	s := newResultStore(DefaultBudget)
	fill := s.fill("s")
	for _, row := range [][]any{
		{int64(2), "Ann", []any{"x", nil}},
		{int64(1), nil, []any{"ANNA"}},
		{int64(12), "bob", nil},
	} {
		fill.add(row, 1)
	}
	fill.put("set", Column{TypeName: "int4"}, Column{TypeName: "text"}, Column{TypeName: "_text"})

	find := func(needle string, column int, desc bool) []Match {
		found, err := s.find("set", needle, column, desc)
		if err != nil {
			t.Fatal(err)
		}
		return found.Matches
	}

	if got, want := find("ann", noColumn, false), []Match{{0, 1}, {1, 2}}; !reflect.DeepEqual(got, want) {
		t.Errorf("ann = %v, want %v", got, want)
	}
	// Sorted by the number, the rows are 1, 2, 12.
	if got, want := find("2", 0, false), []Match{{1, 0}, {2, 0}}; !reflect.DeepEqual(got, want) {
		t.Errorf("sorted = %v, want %v", got, want)
	}
	if got := find("null", noColumn, false); !reflect.DeepEqual(got, []Match{{0, 2}}) {
		t.Errorf("null = %v: only the one written in an array", got)
	}
	if got := find("", noColumn, false); len(got) != 0 {
		t.Errorf("nothing = %v", got)
	}
	if _, err := s.find("gone", "a", noColumn, false); apperr.From(err).Code != apperr.CodeNotFound {
		t.Errorf("a discarded set = %v, want NOT_FOUND", err)
	}
}

func TestFindStopsAtTheMostItLists(t *testing.T) {
	s := newResultStore(DefaultBudget)
	fill := s.fill("s")
	for range maxMatches + 1 {
		fill.add([]any{"a"}, 1)
	}
	fill.put("set", Column{TypeName: "text"})

	found, err := s.find("set", "a", noColumn, false)
	if err != nil || len(found.Matches) != maxMatches || !found.More {
		t.Errorf("found %d, more %v, %v", len(found.Matches), found.More, err)
	}
}
