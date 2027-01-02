package app

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/csvimport"
	"pureSQL/internal/jobs"

	"github.com/google/uuid"
)

type fakeCSV string

func (f fakeCSV) ChooseCSV(context.Context) (string, error) { return string(f), nil }

// fakeImport keeps what it is asked for.
type fakeImport struct {
	err  error
	spec csvimport.Spec
	file csvimport.File
}

func (f *fakeImport) Table(context.Context, csvimport.Target) (csvimport.Table, error) {
	return csvimport.Table{}, f.err
}

func (f *fakeImport) Import(_ context.Context, spec csvimport.Spec, file csvimport.File, report func(csvimport.Progress)) error {
	f.spec, f.file = spec, file
	report(csvimport.Progress{Rows: 2})
	return f.err
}

func TestImportAPI(t *testing.T) {
	path := filepath.Join(t.TempDir(), "orders.csv")
	if err := os.WriteFile(path, []byte("id;name\n1;Ada\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	events := make(chan string, 4)
	svc := &fakeImport{}
	a := &ImportAPI{
		base: base, svc: func() importService { return svc }, files: fakeCSV(path),
		runs: jobs.New(func(_ context.Context, name string, _ any) { events <- name[strings.LastIndex(name, ":")+1:] }),
	}

	file, err := a.ChooseFile()
	if err != nil || file.Name != "orders.csv" || file.Size != 14 || file.Options.Separator != ";" || !file.Options.Header {
		t.Fatalf("ChooseFile = %+v, %v", file, err)
	}
	if p, err := a.Preview(file.Token, file.Options); err != nil || len(p.Rows) != 1 {
		t.Errorf("Preview = %+v, %v", p, err)
	}

	start := func(token string) error {
		return a.Start(uuid.NewString(), token, csvimport.Spec{Columns: []string{"id", ""}})
	}
	// A path is not a token, so the window cannot name a file.
	for _, token := range []string{"", path, uuid.NewString()} {
		if _, err := a.Preview(token, file.Options); codeOf(t, err) != apperr.CodeNotFound {
			t.Errorf("Preview(%q): %v", token, err)
		}
		if err := start(token); codeOf(t, err) != apperr.CodeNotFound {
			t.Errorf("Start(%q): %v", token, err)
		}
	}

	for _, want := range []struct {
		err error
		end string
	}{{nil, "done"}, {apperr.New(apperr.CodeConfirmProduction, "ask"), "error"}} {
		svc.err = want.err
		if err := start(file.Token); err != nil {
			t.Fatal(err)
		}
		for _, name := range []string{"progress", want.end} {
			select {
			case got := <-events:
				if got != name {
					t.Errorf("event %s, want %s", got, name)
				}
			case <-time.After(5 * time.Second):
				t.Fatalf("no %s event", name)
			}
		}
		if svc.file.Path != path || svc.spec.Columns[0] != "id" {
			t.Errorf("imported %+v from %q", svc.spec, svc.file.Path)
		}
	}

	a.files = fakeCSV("")
	if got, err := a.ChooseFile(); err != nil || got.Token != "" {
		t.Errorf("a dismissed dialog gives %+v, %v", got, err)
	}
	// What was chosen before is still there.
	if _, err := a.Preview(file.Token, file.Options); err != nil {
		t.Error(err)
	}
	if err := a.Cancel(uuid.NewString()); codeOf(t, err) != apperr.CodeNotFound {
		t.Errorf("Cancel: %v", err)
	}
}
