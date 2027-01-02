package app

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/dump"
	"pureSQL/internal/jobs"
	"pureSQL/internal/model"
	"pureSQL/internal/store"
)

type fakeDumps struct {
	err, runErr error
	chosen      string // as the last call gave it
}

func (f *fakeDumps) Tools(_ context.Context, _, _, chosen string) (*dump.Tools, error) {
	f.chosen = chosen
	return &dump.Tools{Server: "17.2"}, f.err
}

func (f *fakeDumps) Prepare(_ context.Context, _ dump.Spec, chosen string) (dumpJob, error) {
	f.chosen = chosen
	return fakeJob{f.runErr}, f.err
}

type fakeJob struct{ err error }

func (fakeJob) Database() string                  { return "sh/op" }
func (fakeJob) RestoreCommand(path string) string { return "psql " + path }
func (f fakeJob) Run(_ context.Context, _ string, report func(dump.Progress)) error {
	report(dump.Progress{Bytes: 3})
	return f.err
}

type fakeSettings map[string]string

func (f fakeSettings) Setting(_ context.Context, key string) (string, error) { return f[key], nil }
func (f fakeSettings) SetSetting(_ context.Context, key, value string) error {
	f[key] = value
	return nil
}

// fakeDumpFiles answers both dialogs, and keeps what they were asked.
type fakeDumpFiles struct {
	path, asked string
	err         error
	opened      bool
}

func (f *fakeDumpFiles) ChoosePgDump(_ context.Context, folder string) (string, error) {
	f.asked, f.opened = folder, true
	return f.path, f.err
}

func (f *fakeDumpFiles) SaveDump(_ context.Context, name string, _ exportFormat) (string, error) {
	f.asked, f.opened = name, true
	return f.path, f.err
}

func dumpAPI(svc *fakeDumps, files *fakeDumpFiles, settings fakeSettings, emit jobs.EmitFunc) *DumpAPI {
	return &DumpAPI{
		base: base, svc: func() dumpService { return svc }, settings: func() (settingStore, error) { return settings, nil },
		runs: jobs.New(emit), files: files, now: func() time.Time { return time.Date(2027, 1, 2, 9, 5, 0, 0, time.UTC) },
	}
}

const dumpID = "6f1c1f2e-7d1f-4c0a-9d9f-0a1b2c3d4e5f"

func TestStartDumpRunsAsAJob(t *testing.T) {
	type event struct {
		name string
		data any
	}
	for _, tc := range []struct {
		name, format, offered string
		err                   error
		last                  string
	}{
		{"SQL", dump.FormatPlain, "sh-op 2027-01-02 09.05.sql", nil, "done"},
		{"an archive that fails", dump.FormatCustom, "sh-op 2027-01-02 09.05.dump", &apperr.Error{Code: apperr.CodeInternal, Message: "no", Detail: "pg_dump: error: x"}, "error"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			events := make(chan event, 10)
			files := &fakeDumpFiles{path: "/tmp/a.sql"}
			svc := &fakeDumps{runErr: tc.err}
			a := dumpAPI(svc, files, fakeSettings{store.PgDumpPath: "/my/pg_dump"}, func(_ context.Context, name string, data any) { events <- event{name, data} })

			got, err := a.StartDump(dumpID, dump.Spec{Format: tc.format})
			if err != nil || got != (DumpStarted{Path: "/tmp/a.sql", Restore: "psql /tmp/a.sql"}) || files.asked != tc.offered || svc.chosen != "/my/pg_dump" {
				t.Fatalf("StartDump = %+v, %v, offered %q, with %q", got, err, files.asked, svc.chosen)
			}
			for _, want := range []string{"progress", tc.last} {
				select {
				case e := <-events:
					if e.name != "job:"+dumpID+":"+want {
						t.Errorf("event %s, want %s", e.name, want)
					}
					if failed, ok := e.data.(*apperr.Error); want == "error" && (!ok || failed.Detail != "pg_dump: error: x") {
						t.Errorf("the error lost the words of pg_dump: %+v", e.data)
					}
				case <-time.After(5 * time.Second):
					t.Fatalf("no event %s", want)
				}
			}
		})
	}
}

func TestStartDumpStartsNothing(t *testing.T) {
	start := func(svc *fakeDumps, files *fakeDumpFiles, id string) error {
		a := dumpAPI(svc, files, fakeSettings{}, func(context.Context, string, any) { t.Error("an event") })
		got, err := a.StartDump(id, dump.Spec{Format: dump.FormatPlain})
		if got != (DumpStarted{}) {
			t.Errorf("= %+v", got)
		}
		return err
	}
	if err := start(&fakeDumps{}, &fakeDumpFiles{}, dumpID); err != nil {
		t.Errorf("a dismissed dialog = %v", err)
	}
	if err := start(&fakeDumps{}, &fakeDumpFiles{err: errors.New("no dialog")}, dumpID); codeOf(t, err) != apperr.CodeInternal {
		t.Errorf("a failed dialog = %v", err)
	}
	if err := start(&fakeDumps{}, &fakeDumpFiles{path: "/x"}, "nope"); codeOf(t, err) != apperr.CodeValidation {
		t.Errorf("a bad id = %v", err)
	}
	files := &fakeDumpFiles{path: "/x"}
	if err := start(&fakeDumps{err: model.ErrPasswordRequired}, files, dumpID); codeOf(t, err) != apperr.CodePasswordRequired || files.opened {
		t.Errorf("= %v, and the dialog opened: %t", err, files.opened)
	}
}

// fakeVersion makes the program of the tests a pg_dump that says its version: a
// new file would be checked by macOS first, which can take longer than the limit.
const fakeVersion = "PURESQL_TEST_FAKE_VERSION"

func TestMain(m *testing.M) {
	if says := os.Getenv(fakeVersion); says != "" {
		fmt.Println(says)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func TestChoosePgDump(t *testing.T) {
	good, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv(fakeVersion, "pg_dump (PostgreSQL) 17.2")
	settings := fakeSettings{}
	files := &fakeDumpFiles{path: good}
	svc := &fakeDumps{}
	a := dumpAPI(svc, files, settings, nil)

	if got, err := a.ChoosePgDump(); err != nil || got == nil || got.Major != 17 || settings[store.PgDumpPath] != good {
		t.Fatalf("= %v, %v, kept %v", got, err, settings)
	}
	if _, err := a.FindTools("x", ""); err != nil || svc.chosen != good {
		t.Errorf("FindTools = %v, with %q", err, svc.chosen)
	}

	files.path = ""
	if got, err := a.ChoosePgDump(); got != nil || err != nil || files.asked != filepath.Dir(good) {
		t.Errorf("a dismissed dialog = %v, %v, opened in %q", got, err, files.asked)
	}
	files.path = good
	t.Setenv(fakeVersion, "psql (PostgreSQL) 17.2")
	if got, err := a.ChoosePgDump(); got != nil || codeOf(t, err) != apperr.CodeValidation || !strings.Contains(err.Error(), "not a pg_dump") {
		t.Errorf("another program = %v, %v", got, err)
	}
	if settings[store.PgDumpPath] != good {
		t.Errorf("kept %v", settings)
	}
	// The dialog refuses a folder that is gone.
	settings[store.PgDumpPath] = "/gone/bin/pg_dump"
	if _, _ = a.ChoosePgDump(); files.asked != "" {
		t.Errorf("opened in %q", files.asked)
	}
}

func TestDumpBeforeStartup(t *testing.T) {
	a := testApp(t)
	if _, err := a.Dump.FindTools("x", ""); codeOf(t, err) != apperr.CodeInternal {
		t.Errorf("FindTools = %v", err)
	}
	a.Startup(context.Background())
	if _, err := a.Dump.FindTools("x", ""); codeOf(t, err) != apperr.CodeNotFound {
		t.Errorf("an unknown connection = %v", err)
	}
}
