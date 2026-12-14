package query

import (
	"testing"

	"pureSQL/internal/apperr"
)

func TestCopyWritesEveryRowInTheOrderAsked(t *testing.T) {
	s := newResultStore(DefaultBudget)
	fill := s.fill("s")
	fill.add([]any{int64(2), "O'Hara, \"Jo\"", `{"a":1}`, []any{"x y", nil}, "12345678901234567890.5"}, 1)
	fill.add([]any{int64(1), "", nil, nil, "NaN"}, 1)
	fill.put("set",
		Column{Name: "id", TypeName: "int4"},
		Column{Name: "name", TypeName: "text"},
		Column{Name: "props", TypeName: "jsonb"},
		Column{Name: "tags", TypeName: "_text"},
		Column{Name: "name", TypeName: "numeric"},
	)

	copied := func(format, table string, column int) string {
		out, err := s.copy("set", format, table, column, false)
		if err != nil {
			t.Fatal(err)
		}
		if out.Rows != 2 || out.Cut != 0 {
			t.Errorf("%s: rows %d, cut %d", format, out.Rows, out.Cut)
		}
		return out.Text
	}

	want := `id,name,props,tags,name
2,"O'Hara, ""Jo""","{""a"":1}","{""x y"",NULL}",12345678901234567890.5
1,"",,,NaN
`
	if got := copied("csv", "", noColumn); got != want {
		t.Errorf("csv =\n%s\nwant\n%s", got, want)
	}

	want = `[
  {"id": 1, "name": "", "props": null, "tags": null, "name_2": "NaN"},
  {"id": 2, "name": "O'Hara, \"Jo\"", "props": {"a":1}, "tags": ["x y",null], "name_2": 12345678901234567890.5}
]
`
	if got := copied("json", "", 0); got != want {
		t.Errorf("json =\n%s\nwant\n%s", got, want)
	}

	want = `INSERT INTO public.people ("id", "name", "props", "tags", "name") VALUES (2, 'O''Hara, "Jo"', '{"a":1}', '{"x y",NULL}', 12345678901234567890.5);
INSERT INTO public.people ("id", "name", "props", "tags", "name") VALUES (1, '', NULL, NULL, 'NaN');
`
	if got := copied("insert", "public.people", noColumn); got != want {
		t.Errorf("insert =\n%s\nwant\n%s", got, want)
	}

	if _, err := s.copy("set", "xml", "", noColumn, false); apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("an unknown format = %v, want VALIDATION", err)
	}
	if _, err := s.copy("gone", "csv", "", noColumn, false); apperr.From(err).Code != apperr.CodeNotFound {
		t.Errorf("a discarded set = %v, want NOT_FOUND", err)
	}
}

func TestCopyCountsTheValuesThatWereCut(t *testing.T) {
	s := newResultStore(DefaultBudget)
	fill := s.fill("s")
	fill.add([]any{`\xab…2500`}, 1)
	fill.put("set", Column{Name: "blob", TypeName: "bytea"})

	out, err := s.copy("set", "csv", "", noColumn, false)
	if err != nil || out.Cut != 1 || out.Text != "blob\n\\xab\n" {
		t.Errorf("copy = %+v, %v", out, err)
	}
}
