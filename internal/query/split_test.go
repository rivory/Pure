package query

import (
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"
)

func sqls(script string) []string {
	var out []string
	for _, s := range Split(script) {
		out = append(out, s.SQL)
	}
	return out
}

func TestSplit(t *testing.T) {
	cases := []struct {
		name   string
		script string
		want   []string
	}{
		{"empty", "", nil},
		{"only space and semicolons", " ; ;\n", nil},
		{"one statement, no semicolon", "select 1", []string{"select 1"}},
		{"two statements", "select 1; select 2;", []string{"select 1", "select 2"}},
		{"trims white space", "  select 1  ;\n\n  select 2\n", []string{"select 1", "select 2"}},
		{"semicolon in a string", "select 'a;b'; select 2", []string{"select 'a;b'", "select 2"}},
		{"doubled quote in a string", "select 'it''s; fine'; select 2", []string{"select 'it''s; fine'", "select 2"}},
		{"semicolon in a quoted name", `select "a;b" from t; select 2`, []string{`select "a;b" from t`, "select 2"}},
		{"backslash in E string", `select E'a\';b'; select 2`, []string{`select E'a\';b'`, "select 2"}},
		{"backslash in plain string is not an escape", `select 'a\'; select 2`, []string{`select 'a\'`, "select 2"}},
		{"e at the end of a name is not E string", `select name'x\'; select 2`, []string{`select name'x\'`, "select 2"}},
		{"dollar quote", "do $$ begin perform 1; end $$; select 2", []string{"do $$ begin perform 1; end $$", "select 2"}},
		{"tagged dollar quote", "create function f() returns int as $body$ select 1; $$ ; $body$ language sql; select 2",
			[]string{"create function f() returns int as $body$ select 1; $$ ; $body$ language sql", "select 2"}},
		{"parameter is not a dollar quote", "select $1; select $2", []string{"select $1", "select $2"}},
		{"dollar inside a name", "select a$b$c; select 2", []string{"select a$b$c", "select 2"}},
		{"line comment", "select 1 -- a; b\n; select 2", []string{"select 1 -- a; b", "select 2"}},
		{"line comment that a carriage return ends", "select 1 -- a; b\r; select 2", []string{"select 1 -- a; b", "select 2"}},
		{"block comment", "select 1 /* a; b */; select 2", []string{"select 1 /* a; b */", "select 2"}},
		{"nested block comment", "select 1 /* a /* b; */ c; */; select 2", []string{"select 1 /* a /* b; */ c; */", "select 2"}},
		{"comment-only piece is dropped", "-- note\n; /* x */ ; select 1", []string{"select 1"}},
		{"leading comment stays with its statement", "-- first\nselect 1; select 2", []string{"-- first\nselect 1", "select 2"}},
		{"unterminated string runs to the end", "select 'a; select 2", []string{"select 'a; select 2"}},
		{"unterminated comment runs to the end", "select 1; /* a; select 2", []string{"select 1"}},
		{"unterminated dollar quote runs to the end", "do $$ a; b", []string{"do $$ a; b"}},
		{"unicode", "select 'é;ü'; select 'ß'", []string{"select 'é;ü'", "select 'ß'"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := sqls(tc.script)
			if !reflect.DeepEqual(got, tc.want) {
				t.Errorf("Split(%q) = %q, want %q", tc.script, got, tc.want)
			}
		})
	}
}

func TestSplitOffsetsPointIntoTheScript(t *testing.T) {
	script := "  select 1 ;\n-- c\n  select 'é';"
	for _, s := range Split(script) {
		if script[s.Start:s.End] != s.SQL {
			t.Errorf("script[%d:%d] = %q, want %q", s.Start, s.End, script[s.Start:s.End], s.SQL)
		}
	}
}

func FuzzSplit(f *testing.F) {
	for _, seed := range []string{
		"select 1; select 2", "select 'a;b'", "do $$ x; $$", "/* a /* b */ */ select 1",
		"E'\\';'", "select $1", "a$b$c; d", "--x\n;y", "\"a;b\"", "'", "$", "/*", "$a$",
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, script string) {
		prev := 0
		for _, s := range Split(script) {
			if s.Start < prev || s.End <= s.Start || s.End > len(script) {
				t.Fatalf("bad offsets %+v in %q", s, script)
			}
			if script[s.Start:s.End] != s.SQL {
				t.Fatalf("SQL does not match its offsets: %+v in %q", s, script)
			}
			if strings.TrimSpace(s.SQL) != s.SQL || s.SQL == "" {
				t.Fatalf("statement not trimmed or empty: %q", s.SQL)
			}
			if utf8.ValidString(script) && !utf8.ValidString(s.SQL) {
				t.Fatalf("split inside a character: %q", s.SQL)
			}
			prev = s.End
		}
	})
}
