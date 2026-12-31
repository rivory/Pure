package query

import (
	"path/filepath"
	"strings"
	"testing"

	"pureSQL/internal/apperr"
)

// A result that was cut short can be edited and exported in full: the store
// keeps what each of them needs. The export has the session to itself meanwhile,
// and a plan in between leaves both working.
func TestEditExportAndExplainShareASession(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	must(t, s, `create table t (id int primary key, name text);
		insert into t select i, 'n' || i from generate_series(1, 50001) i`)
	const sql = "select id, name from t order by id"
	set := read(t, s, sql)
	if !set.Truncated || !set.Rerunnable {
		t.Fatalf("truncated = %v, rerunnable = %v", set.Truncated, set.Rerunnable)
	}
	if err := f.engine.Hold(set.ID, true); err != nil {
		t.Fatal(err)
	}
	change := ChangeSet{Changes: []Change{update(set, 0, 1, "Ana")}}

	plan, err := s.Explain(bg, ExplainRequest{SQL: sql, Analyze: true})
	if err != nil || plan.Error != nil {
		t.Fatalf("Explain: %v, %+v", err, plan)
	}

	path := filepath.Join(t.TempDir(), "out.csv")
	tried := false
	err = f.engine.Export(bg, ExportSpec{ResultID: set.ID, Format: "csv", Column: noColumn, AllRows: true}, path, func(ExportProgress) {
		if tried {
			return
		}
		tried = true
		_, applying := s.Apply(bg, change, false)
		_, explaining := s.Explain(bg, ExplainRequest{SQL: sql})
		_, running := s.Run(bg, Request{SQL: "select 1"})
		for name, err := range map[string]error{"apply": applying, "explain": explaining, "run": running} {
			if e := apperr.From(err); e == nil || e.Code != apperr.CodeBusy || !strings.Contains(e.Message, "export") {
				t.Errorf("%s during the export = %v, want BUSY that names it", name, err)
			}
		}
	})
	if err != nil || !tried {
		t.Fatalf("Export: %v, reported = %v", err, tried)
	}
	if got := strings.Count(readFile(t, path), "\n"); got != 50001 {
		t.Errorf("%d lines, want 50001", got)
	}

	applied(t, s, change)
	if got := f.cell("select name from t where id = 1"); got != "Ana" {
		t.Errorf("name = %s, want Ana", got)
	}
}
