package query

import (
	"reflect"
	"testing"

	"pureSQL/internal/apperr"
)

func TestOrderOfComparesByTheTypeOfTheColumn(t *testing.T) {
	for _, c := range []struct {
		name, typeName string
		values         []any
		want           []any
	}{
		{"numbers", "int4", []any{int64(10), nil, int64(9), int64(-1)}, []any{int64(-1), int64(9), int64(10), nil}},
		{"numeric as text", "numeric", []any{"10.5", "NaN", "9", "Infinity", "-Infinity"}, []any{"-Infinity", "9", "10.5", "Infinity", "NaN"}},
		{"long whole numbers", "int8", []any{"9007199254740995", "9007199254740993"}, []any{"9007199254740993", "9007199254740995"}},
		{"text of either case", "text", []any{"b", "A", "a", "C"}, []any{"A", "a", "b", "C"}},
		{"timestamptz", "timestamptz", []any{"2026-01-01T00:00:00.5Z", "2026-01-01T00:00:00Z", "infinity"}, []any{"2026-01-01T00:00:00Z", "2026-01-01T00:00:00.5Z", "infinity"}},
		{"intervals", "interval", []any{"10 days", "2 days", "1 mon", "-01:00:00"}, []any{"-01:00:00", "2 days", "10 days", "1 mon"}},
		{"addresses", "inet", []any{"10.0.0.10", "10.0.0.2"}, []any{"10.0.0.2", "10.0.0.10"}},
		{"booleans", "bool", []any{true, false}, []any{false, true}},
	} {
		rows := make([][]any, len(c.values))
		for i, v := range c.values {
			rows[i] = []any{v}
		}
		got := []any{}
		for _, i := range orderOf(rows, 0, kindOf(c.typeName), false) {
			got = append(got, rows[i][0])
		}
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}

func TestSortedPageKeepsNullsLastAndTiesInPlace(t *testing.T) {
	s := newResultStore(DefaultBudget)
	fill := s.fill("s")
	for _, row := range [][]any{{int64(1), "a"}, {nil, "b"}, {int64(2), "c"}, {int64(1), "d"}} {
		fill.add(row, 1)
	}
	fill.put("set", Column{TypeName: "int4"}, Column{TypeName: "text"})

	names := func(offset, limit, column int, desc bool) string {
		page, err := s.sortedPage("set", offset, limit, column, desc)
		if err != nil {
			t.Fatal(err)
		}
		out := ""
		for _, row := range page.Rows {
			out += row[1].(string)
		}
		return out
	}

	if got := names(0, 10, 0, false); got != "adcb" {
		t.Errorf("ascending = %q, want adcb", got)
	}
	if got := names(0, 10, 0, true); got != "cadb" {
		t.Errorf("descending = %q, want cadb", got)
	}
	if got := names(1, 2, 1, true); got != "cb" {
		t.Errorf("a page = %q, want cb", got)
	}
	// The rows themselves are as they were read.
	if page, _ := s.page("set", 0, 4); page.Rows[0][1] != "a" || page.Rows[1][1] != "b" {
		t.Errorf("page = %v", page.Rows)
	}

	if _, err := s.sortedPage("set", 0, 10, 2, false); apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("an unknown column = %v, want VALIDATION", err)
	}
	if _, err := s.sortedPage("gone", 0, 10, 0, false); apperr.From(err).Code != apperr.CodeNotFound {
		t.Errorf("a discarded set = %v, want NOT_FOUND", err)
	}
}
