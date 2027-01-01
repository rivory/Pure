package dump

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"pureSQL/internal/apperr"
)

func TestArgs(t *testing.T) {
	for _, tc := range []struct {
		name string
		spec Spec
		want []string // after the three first
	}{
		{"everything", Spec{Scope: ScopeDatabase, Content: ContentAll, Format: FormatPlain}, nil},
		{"names of another scope are left out", Spec{Scope: ScopeDatabase, Content: ContentSchema, Format: FormatCustom, Schemas: []string{"x"}}, []string{"--schema-only"}},
		{"schemas", Spec{Scope: ScopeSchemas, Content: ContentData, Format: FormatPlain, Schemas: []string{"public", "My.Schema*"}},
			[]string{"--data-only", "--strict-names", `--schema="public"`, `--schema="My.Schema*"`}},
		{"tables", Spec{Scope: ScopeTables, Content: ContentAll, Format: FormatPlain, Tables: []Table{{"public", `a"b?`}, {"-x", "--file=y"}}},
			[]string{"--strict-names", `--table="public"."a""b?"`, `--table="-x"."--file=y"`}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := tc.spec.args()
			if err != nil {
				t.Fatal(err)
			}
			want := append([]string{"--verbose", "--no-password", "--format=" + tc.spec.Format}, tc.want...)
			if !slices.Equal(got, want) {
				t.Errorf("= %q, want %q", got, want)
			}
		})
	}
}

func TestBadSpecs(t *testing.T) {
	good := Spec{Scope: ScopeDatabase, Content: ContentAll, Format: FormatPlain}
	for name, change := range map[string]func(*Spec){
		"scope":      func(s *Spec) { s.Scope = "" },
		"no schemas": func(s *Spec) { s.Scope = ScopeSchemas },
		"no tables":  func(s *Spec) { s.Scope = ScopeTables },
		"content":    func(s *Spec) { s.Content = "--x" },
		"format":     func(s *Spec) { s.Format = "directory" },
	} {
		s := good
		change(&s)
		if e := apperr.From(s.validate()); e == nil || e.Code != apperr.CodeValidation {
			t.Errorf("%s: %v, want VALIDATION", name, e)
		}
	}
	if err := good.validate(); err != nil {
		t.Error(err)
	}

	many := Spec{Scope: ScopeTables, Tables: make([]Table, 50_000)}
	if _, err := many.args(); err == nil || !strings.Contains(err.Error(), "too many names") {
		t.Errorf("50,000 tables: %v", err)
	}
}

func TestRestoreCommand(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the quotes are those of another shell there")
	}
	dir := t.TempDir()
	tool := Tool{Path: filepath.Join(dir, "pg_dump")}

	if got := restoreCommand(tool, FormatPlain, "/tmp/shop.sql"); got != "psql --no-psqlrc --dbname=new_database --file=/tmp/shop.sql" {
		t.Errorf("= %s", got)
	}
	if got := restoreCommand(tool, FormatPlain, "/tmp/a b.sql"); got != "psql --no-psqlrc --dbname=new_database --file='/tmp/a b.sql'" {
		t.Errorf("= %s", got)
	}
	if err := os.WriteFile(filepath.Join(dir, "pg_restore"), nil, 0o700); err != nil {
		t.Fatal(err)
	}
	want := dir + `/pg_restore --dbname=new_database '/tmp/it'\''s $HOME.dump'`
	if got := restoreCommand(tool, FormatCustom, "/tmp/it's $HOME.dump"); got != want {
		t.Errorf("= %s, want %s", got, want)
	}
}
