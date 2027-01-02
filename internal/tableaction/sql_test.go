package tableaction

import (
	"strings"
	"testing"

	"pureSQL/internal/apperr"
	"pureSQL/internal/conn"
	"pureSQL/internal/schema"
)

func TestSQL(t *testing.T) {
	deps := []string{"view v depends on table t"}
	for _, tc := range []struct {
		spec Spec
		want string
	}{
		{Spec{Action: Rename, Kind: schema.KindTable, NewName: "Or\"ders"}, `ALTER TABLE "app"."a""b" RENAME TO "Or""ders";`},
		{Spec{Action: Rename, Kind: schema.KindPartitioned, NewName: "x"}, `ALTER TABLE "app"."a""b" RENAME TO "x";`},
		{Spec{Action: Rename, Kind: schema.KindView, NewName: "x"}, `ALTER VIEW "app"."a""b" RENAME TO "x";`},
		{Spec{Action: Rename, Kind: schema.KindMatView, NewName: "x"}, `ALTER MATERIALIZED VIEW "app"."a""b" RENAME TO "x";`},
		{Spec{Action: Rename, Kind: schema.KindForeign, NewName: "x"}, `ALTER FOREIGN TABLE "app"."a""b" RENAME TO "x";`},
		{Spec{Action: Empty, Kind: schema.KindTable}, `TRUNCATE TABLE ONLY "app"."a""b";`},
		{Spec{Action: Empty, Kind: schema.KindPartitioned, Dependents: deps}, `TRUNCATE TABLE "app"."a""b" CASCADE;`},
		{Spec{Action: Drop, Kind: schema.KindTable}, `DROP TABLE "app"."a""b";`},
		{Spec{Action: Drop, Kind: schema.KindMatView, Dependents: deps}, `DROP MATERIALIZED VIEW "app"."a""b" CASCADE;`},
		{Spec{Action: Refresh, Kind: schema.KindMatView}, `REFRESH MATERIALIZED VIEW "app"."a""b";`},
	} {
		tc.spec.Schema, tc.spec.Name = "app", `a"b`
		if got, err := tc.spec.SQL(); err != nil || got != tc.want {
			t.Errorf("%s %s = %q, %v, want %q", tc.spec.Action, tc.spec.Kind, got, err, tc.want)
		}
	}
}

func TestSQLRefuses(t *testing.T) {
	table := Spec{Schema: "public", Name: "t", Kind: schema.KindTable, Action: Drop}
	for name, change := range map[string]func(*Spec){
		"no action":          func(s *Spec) { s.Action = "" },
		"an unknown kind":    func(s *Spec) { s.Kind = "function" },
		"no name":            func(s *Spec) { s.Name = "" },
		"no schema":          func(s *Spec) { s.Schema = "" },
		"pg_catalog":         func(s *Spec) { s.Schema = "pg_catalog" },
		"information_schema": func(s *Spec) { s.Schema = "information_schema" },
		"emptying a view":    func(s *Spec) { s.Action, s.Kind = Empty, schema.KindView },
		"emptying elsewhere": func(s *Spec) { s.Action, s.Kind = Empty, schema.KindForeign },
		"refreshing a table": func(s *Spec) { s.Action = Refresh },
		"no new name":        func(s *Spec) { s.Action = Rename },
		"the same name":      func(s *Spec) { s.Action, s.NewName = Rename, "t" },
		"a name cut short":   func(s *Spec) { s.Action, s.NewName = Rename, strings.Repeat("é", 32) },
		"a name with a zero": func(s *Spec) { s.Action, s.NewName = Rename, "a\x00b" },
	} {
		s := table
		change(&s)
		sql, err := s.SQL()
		if e := apperr.From(err); sql != "" || e == nil || e.Code != apperr.CodeValidation {
			t.Errorf("%s: %q, %v", name, sql, err)
		}
		// Nothing is opened for it.
		if _, err := New(conn.Unavailable(nil)).Run(t.Context(), s); apperr.From(err) == nil || apperr.From(err).Code != apperr.CodeValidation {
			t.Errorf("%s: Run = %v", name, err)
		}
	}
}
