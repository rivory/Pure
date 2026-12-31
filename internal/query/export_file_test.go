package query

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
)

func ignore(ExportProgress) {}

// exportEngine is an engine with a set "set" of rows n, note: 3 NULL, 1 "NULL",
// 4 "", 2 "b".
func exportEngine() *Engine {
	e := NewEngine(nil, DefaultBudget)
	fill := e.results.fill("s")
	for _, row := range [][]any{{int64(3), nil}, {int64(1), "NULL"}, {int64(4), ""}, {int64(2), "b"}} {
		fill.add(row, 1)
	}
	fill.put("set", Column{Name: "n", TypeName: "int4"}, Column{Name: "note", TypeName: "text"})
	return e
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// onlyFiles fails when the folder holds anything else, such as a partial file.
func onlyFiles(t *testing.T, dir string, want ...string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, e := range entries {
		got = append(got, e.Name())
	}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("files = %v, want %v", got, want)
	}
}

func TestExportWritesTheOptionsAsked(t *testing.T) {
	e := exportEngine()
	for name, c := range map[string]struct {
		spec ExportSpec
		want string
	}{
		"csv":       {ExportSpec{Format: "csv", Column: noColumn, Header: true}, "n,note\n3,\n1,NULL\n4,\"\"\n2,b\n"},
		"null word": {ExportSpec{Format: "csv", Column: noColumn, NullWord: true}, "3,NULL\n1,\"NULL\"\n4,\"\"\n2,b\n"},
		"sorted":    {ExportSpec{Format: "csv", Column: 0, Desc: true}, "4,\"\"\n3,\n2,b\n1,NULL\n"},
		"spans":     {ExportSpec{Format: "csv", Column: 0, Spans: []Span{{0, 0}, {2, 3}}}, "1,NULL\n3,\n4,\"\"\n"},
		"json":      {ExportSpec{Format: "json", Column: noColumn, Spans: []Span{{0, 0}}}, "[\n  {\"n\": 3, \"note\": null}\n]\n"},
		"insert":    {ExportSpec{Format: "insert", Table: "public.t", Column: noColumn, Spans: []Span{{3, 3}}}, "INSERT INTO public.t (\"n\", \"note\") VALUES (2, 'b');\n"},
	} {
		dir := t.TempDir()
		path := filepath.Join(dir, "out")
		c.spec.ResultID = "set"
		var last ExportProgress
		if err := e.Export(bg, c.spec, path, func(p ExportProgress) { last = p }); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if got := readFile(t, path); got != c.want {
			t.Errorf("%s = %q, want %q", name, got, c.want)
		}
		if last.Bytes != int64(len(c.want)) || last.Rows != last.Total || last.Rows == 0 {
			t.Errorf("%s: the last report = %+v", name, last)
		}
		onlyFiles(t, dir, "out")
	}
}

func TestExportCountsTheValuesThatWereCut(t *testing.T) {
	e := NewEngine(nil, DefaultBudget)
	fill := e.results.fill("s")
	fill.add([]any{`\xab…2500`, []any{`\xab…9000`, `\x00`, nil}}, 1)
	fill.put("set", Column{Name: "a", TypeName: "bytea"}, Column{Name: "b", TypeName: "_bytea"})

	var last ExportProgress
	err := e.Export(bg, ExportSpec{ResultID: "set", Format: "csv", Column: noColumn}, filepath.Join(t.TempDir(), "x"), func(p ExportProgress) { last = p })
	if err != nil || last.Cut != 2 {
		t.Errorf("cut = %d, %v, want 2", last.Cut, err)
	}
}

func TestAFailedExportKeepsTheFileThatWasThere(t *testing.T) {
	e := exportEngine()
	dir := t.TempDir()
	path := filepath.Join(dir, "out.csv")
	if err := os.WriteFile(path, []byte("before"), 0o600); err != nil {
		t.Fatal(err)
	}

	cancelled, cancel := context.WithCancel(bg)
	cancel()
	spec := ExportSpec{ResultID: "set", Format: "csv", Column: noColumn}
	if err := e.Export(cancelled, spec, path, ignore); apperr.From(err).Code != apperr.CodeCancelled {
		t.Errorf("cancelled = %v, want CANCELLED", err)
	}

	rows := 0
	next := func() ([]any, error) {
		if rows++; rows > 10 {
			return nil, errors.New("the server went away")
		}
		return []any{int64(1)}, nil
	}
	if err := writeRows(spec, path, []Column{{Name: "n"}}, 0, next, ignore); err == nil {
		t.Error("an error in the middle was lost")
	}

	if got := readFile(t, path); got != "before" {
		t.Errorf("the file = %q", got)
	}
	onlyFiles(t, dir, "out.csv")

	// A good one replaces it, and keeps its permissions, which Windows has not.
	if err := e.Export(bg, spec, path, ignore); err != nil {
		t.Fatal(err)
	}
	if got := readFile(t, path); !strings.HasPrefix(got, "3,\n") {
		t.Errorf("the file = %q", got)
	}
	if info, _ := os.Stat(path); runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Errorf("mode = %v", info.Mode())
	}
	onlyFiles(t, dir, "out.csv")
}

func TestExportSaysWhyItCannotWrite(t *testing.T) {
	e := exportEngine()
	dir := t.TempDir()
	spec := ExportSpec{ResultID: "set", Format: "csv", Column: noColumn}

	err := e.Export(bg, spec, filepath.Join(dir, "none", "out.csv"), ignore)
	if err == nil || !strings.HasPrefix(err.Error(), "The file could not be written: ") || strings.Contains(err.Error(), "partial") {
		t.Errorf("a missing folder = %v", err)
	}
	if err := e.Export(bg, spec, dir, ignore); apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("a folder = %v, want VALIDATION", err)
	}
	for want, bad := range map[string]ExportSpec{
		apperr.CodeNotFound:   {ResultID: "gone", Format: "csv", Column: noColumn},
		apperr.CodeValidation: {ResultID: "set", Format: "xml", Column: noColumn},
	} {
		if err := e.Export(bg, bad, filepath.Join(dir, "x"), ignore); apperr.From(err).Code != want {
			t.Errorf("%+v = %v, want %s", bad, err, want)
		}
	}
	// The set is whole, so its statement was not kept.
	spec.AllRows = true
	if err := e.Export(bg, spec, filepath.Join(dir, "x"), ignore); apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("all rows of a whole result = %v, want VALIDATION", err)
	}
	onlyFiles(t, dir)
}

func TestExportFollowsALinkAndTakesALongName(t *testing.T) {
	e := exportEngine()
	dir := t.TempDir()
	target := filepath.Join(dir, "target")
	link := filepath.Join(dir, "link")
	if err := os.WriteFile(target, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, link); err != nil {
		t.Skip(err)
	}
	spec := ExportSpec{ResultID: "set", Format: "csv", Column: noColumn}
	if err := e.Export(bg, spec, link, ignore); err != nil {
		t.Fatal(err)
	}
	if info, _ := os.Lstat(link); info.Mode()&os.ModeSymlink == 0 || readFile(t, target) == "" {
		t.Error("the link was replaced and not its target")
	}

	if err := e.Export(bg, spec, filepath.Join(dir, strings.Repeat("é", 125)), ignore); err != nil {
		t.Errorf("a long name: %v", err)
	}
}

func TestExportPreviewIsShort(t *testing.T) {
	e := exportEngine()
	got, err := e.ExportPreview(ExportSpec{ResultID: "set", Format: "csv", Column: 0, Header: true})
	if want := "n,note\n1,NULL\n2,b\n3,\n"; err != nil || got != want {
		t.Errorf("preview = %q, %v, want %q", got, err, want)
	}
	// All rows come in the order of the server, whatever is sorted or selected.
	got, err = e.ExportPreview(ExportSpec{ResultID: "set", Format: "csv", Column: 0, Spans: []Span{{1, 1}}, AllRows: true})
	if want := "3,\n1,NULL\n4,\"\"\n"; err != nil || got != want {
		t.Errorf("preview of all = %q, %v, want %q", got, err, want)
	}

	fill := e.results.fill("s")
	fill.add([]any{strings.Repeat("é", 5000)}, 1)
	fill.put("long", Column{Name: "x", TypeName: "text"})
	got, err = e.ExportPreview(ExportSpec{ResultID: "long", Format: "csv", Column: noColumn})
	if err != nil || len(got) > previewBytes+len("…") || !strings.HasSuffix(got, "é…") {
		t.Errorf("a long preview has %d bytes, %v", len(got), err)
	}
}

// The tests below need a server.

func exportAll(f *fixture, id, path string) (ExportProgress, error) {
	var last ExportProgress
	err := f.engine.Export(bg, ExportSpec{ResultID: id, Format: "csv", Column: noColumn, AllRows: true}, path, func(p ExportProgress) { last = p })
	return last, err
}

func TestExportAllRunsTheQueryAgain(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	const n = 60_000
	path := filepath.Join(t.TempDir(), "all.csv")

	set := run(t, s, fmt.Sprintf("select g, null::text, case when g > 59990 then repeat('x', 2000)::bytea end from generate_series(1, %d) g", n)).Statements[0].Set
	if !set.Truncated || !set.Rerunnable {
		t.Fatalf("set = truncated %v, rerunnable %v", set.Truncated, set.Rerunnable)
	}
	last, err := exportAll(f, set.ID, path)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSuffix(readFile(t, path), "\n"), "\n")
	// The bytea is whole, not cut at 1 KB.
	if want := fmt.Sprintf("%d,,\\x%s", n, strings.Repeat("78", 2000)); len(lines) != n || lines[n-1] != want {
		t.Errorf("%d lines, the last has %d bytes", len(lines), len(lines[len(lines)-1]))
	}
	if last.Rows != n || last.Total != 0 || last.Cut != 0 {
		t.Errorf("the last report = %+v", last)
	}
	if res := run(t, s, "create table still_writes ()"); res.TxStatus != TxIdle || res.Statements[0].Error != nil {
		t.Errorf("after the export: %v, %+v", res.TxStatus, res.Statements[0].Error)
	}
}

func TestExportAllRefusesToWrite(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	dir := t.TempDir()
	path := filepath.Join(dir, "x.csv")
	run(t, s, `create table log (n int);
		create function noted(n int) returns int language sql volatile as 'insert into log values (n) returning n'`)

	set := run(t, s, "select noted(g) from generate_series(1, 50001) g").Statements[0].Set
	_, err := exportAll(f, set.ID, path)
	if err == nil || !strings.Contains(err.Error(), "read-only transaction") {
		t.Errorf("a function that writes = %v", err)
	}
	if got := run(t, s, "select count(*) from log").Statements[0].Set.Rows[0][0]; got != int64(50001) {
		t.Errorf("log has %v rows, want those of the run only", got)
	}

	res := run(t, s, "begin; select g from generate_series(1, 50001) g")
	_, err = exportAll(f, res.Statements[1].Set.ID, path)
	if apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("with a transaction open = %v, want VALIDATION", err)
	}
	if got := run(t, s, "select 1").TxStatus; got != TxActive {
		t.Errorf("the transaction = %v, want it still open", got)
	}
	// Once it has ended, it can.
	run(t, s, "commit")
	if last, err := exportAll(f, res.Statements[1].Set.ID, path); err != nil || last.Rows != 50001 {
		t.Errorf("after commit = %+v, %v", last, err)
	}

	set = run(t, s, "with w as (insert into log select generate_series(1, 50001) returning n) select n from w").Statements[0].Set
	if !set.Truncated || set.Rerunnable {
		t.Errorf("a statement that writes is rerunnable: %+v", set.Rerunnable)
	}
	onlyFiles(t, dir, "x.csv")
}

// cancelledExport starts an export of all the rows of a query with many
// rows, stops it once it writes, and returns its error.
func cancelledExport(t *testing.T, f *fixture, s *Session, path string, stop func(cancel func())) error {
	t.Helper()
	set := run(t, s, "select g, repeat('x', 200) from generate_series(1, 500000) g").Statements[0].Set
	ctx, cancel := context.WithCancel(bg)
	defer cancel()
	first := make(chan struct{})
	ended := make(chan error, 1)
	reports := 0
	go func() {
		ended <- f.engine.Export(ctx, ExportSpec{ResultID: set.ID, Format: "csv", Column: noColumn, AllRows: true}, path, func(ExportProgress) {
			if reports++; reports == 1 {
				close(first)
			}
		})
	}()
	select {
	case <-first:
	case err := <-ended:
		t.Fatalf("ended before a report: %v", err)
	}
	stop(cancel)
	select {
	case err := <-ended:
		return err
	case <-time.After(20 * time.Second):
		t.Fatal("the export did not stop")
		return nil
	}
}

func TestTheSessionWorksAfterACancelledExport(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	dir := t.TempDir()

	err := cancelledExport(t, f, s, filepath.Join(dir, "x.csv"), func(cancel func()) {
		_, busy := s.Run(bg, Request{SQL: "select 1"})
		if e := apperr.From(busy); e == nil || e.Code != apperr.CodeBusy || !strings.Contains(e.Message, "export") {
			t.Errorf("a run meanwhile = %v, want BUSY for the export", busy)
		}
		cancel()
	})

	if apperr.From(err).Code != apperr.CodeCancelled {
		t.Errorf("err = %v, want CANCELLED", err)
	}
	onlyFiles(t, dir)
	if res := run(t, s, "select 1"); res.TxStatus != TxIdle {
		t.Errorf("tx = %v", res.TxStatus)
	}
}

func TestClosingTheTabStopsAnExportOfAllRows(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	dir := t.TempDir()

	err := cancelledExport(t, f, s, filepath.Join(dir, "x.csv"), func(func()) { _ = s.Close(bg) })

	if apperr.From(err).Code != apperr.CodeCancelled {
		t.Errorf("err = %v, want CANCELLED", err)
	}
	onlyFiles(t, dir)
}

func TestAStatementTimeoutIsNotACancel(t *testing.T) {
	f := newFixture(t, DefaultBudget)
	s := f.open()
	dir := t.TempDir()
	set := run(t, s, "select g from generate_series(1, 50001) g where g < 50001 or pg_sleep(0.6) is not null").Statements[0].Set
	run(t, s, "set statement_timeout = 300")

	_, err := exportAll(f, set.ID, filepath.Join(dir, "x.csv"))

	if e := apperr.From(err); e == nil || e.Code != apperr.CodeInternal || !strings.Contains(e.Message, "statement timeout") {
		t.Errorf("err = %v, want the timeout", err)
	}
	onlyFiles(t, dir)
}
