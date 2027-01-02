package dump

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/conn"
	"pureSQL/internal/model"
)

// The dump with a script in the place of pg_dump, so that it runs everywhere but
// on Windows.

// fakeJob is a dump of a connection with a password, by a script.
func fakeJob(t *testing.T, text string) *Job {
	t.Helper()
	spec := Spec{Scope: ScopeTables, Content: ContentAll, Format: FormatPlain, Tables: []Table{{"public", "orders"}}}
	args, err := spec.args()
	if err != nil {
		t.Fatal(err)
	}
	return &Job{
		tool: Tool{Path: script(t, filepath.Join(t.TempDir(), "pg_dump"), text)},
		spec: spec,
		args: args,
		conn: model.Connection{Host: "localhost", Port: 5432, Username: "u", Password: secret},
		svc:  New(conn.New(nil, nil)),
	}
}

const secret = "needle-password"

func none(Progress) {}

// only checks that the folder holds this file alone, with this text.
func only(t *testing.T, path, text string) {
	t.Helper()
	files, err := os.ReadDir(filepath.Dir(path))
	if err != nil {
		t.Fatal(err)
	}
	if text == "" {
		if len(files) != 0 {
			t.Errorf("left behind: %v", files)
		}
		return
	}
	if len(files) != 1 {
		t.Errorf("files: %v, want one", files)
	}
	if got, err := os.ReadFile(path); string(got) != text || err != nil {
		t.Errorf("the file holds %q, %v, want %q", got, err, text)
	}
}

func TestRunWritesTheFileAndGivesNoSecretAway(t *testing.T) {
	// The script writes its arguments and its environment in the dump.
	job := fakeJob(t, `echo "args: $*"; env; cat "$PGPASSFILE"
echo 'pg_dump: dumping contents of table "public.orders"' >&2
echo 'pg_dump: warning: careful' >&2`)
	path := filepath.Join(t.TempDir(), "x.sql")
	// One that everyone can read: a dump must not be.
	if err := os.WriteFile(path, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	var last Progress
	if err := job.Run(context.Background(), path, func(p Progress) { last = p }); err != nil {
		t.Fatal(err)
	}

	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Errorf("mode = %v, %v, want 0600", info.Mode(), err)
	}
	if want := (Progress{"public.orders", 1, info.Size(), "pg_dump: warning: careful"}); last != want {
		t.Errorf("progress = %+v, want %+v", last, want)
	}
	text, _ := os.ReadFile(path)
	// It is in the password file, and there only.
	before, after, ok := strings.Cut(string(text), "*:*:*:*:"+secret)
	if !ok || strings.Contains(before+after, secret) {
		t.Errorf("the password is not only in its file:\n%s", text)
	}
	if !strings.Contains(before, `args: --verbose --no-password --format=plain --strict-names --table="public"."orders"`) {
		t.Errorf("args:\n%s", before)
	}
}

func TestAFailedDumpLeavesTheOldFile(t *testing.T) {
	for _, old := range []string{"", "old"} {
		job := fakeJob(t, `echo partial; echo "pg_dump: error: permission denied for table t" >&2; exit 1`)
		path := filepath.Join(t.TempDir(), "x.sql")
		if old != "" {
			if err := os.WriteFile(path, []byte(old), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		e := apperr.From(job.Run(context.Background(), path, none))
		if e == nil || e.Code != apperr.CodeInternal || e.Detail != "pg_dump: error: permission denied for table t" {
			t.Errorf("err = %+v", e)
		}
		only(t, path, old)
	}
}

func TestAProgramThatDoesNotStart(t *testing.T) {
	job := fakeJob(t, "")
	job.tool.Path += "-gone"
	path := filepath.Join(t.TempDir(), "x.sql")
	if err := job.Run(context.Background(), path, none); err == nil || !strings.Contains(err.Error(), "could not be started") {
		t.Errorf("err = %v", err)
	}
	only(t, path, "")
}

func TestCancelStopsTheProgramAndLeavesNothing(t *testing.T) {
	for name, text := range map[string]string{
		"one that listens": `echo partial; sleep 60`,
		// It has to be killed.
		"one that does not": `trap "" TERM; echo partial; while :; do sleep 1; done`,
	} {
		t.Run(name, func(t *testing.T) {
			tmp := t.TempDir()
			t.Setenv("TMPDIR", tmp)
			job := fakeJob(t, text)
			path := filepath.Join(t.TempDir(), "x.sql")
			if err := os.WriteFile(path, []byte("old"), 0o600); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			began := time.Now()
			// Once it has written something.
			err := job.Run(ctx, path, func(p Progress) {
				if p.Bytes > 0 {
					cancel()
				}
			})
			if e := apperr.From(err); e == nil || e.Code != apperr.CodeCancelled {
				t.Errorf("err = %v, want CANCELLED", err)
			}
			if d := time.Since(began); d > 30*time.Second {
				t.Errorf("it took %v", d)
			}
			only(t, path, "old")
			only(t, filepath.Join(tmp, "x"), "") // nor the file with the password
		})
	}
}

// fakeConnections fails before anything runs.
type fakeConnections struct {
	Connections
	err error
}

func (f fakeConnections) Resolve(context.Context, string) (model.Connection, error) {
	return model.Connection{}, f.err
}

func TestPrepareChecksFirst(t *testing.T) {
	s := New(fakeConnections{err: model.ErrPasswordRequired})
	if _, err := s.Prepare(context.Background(), Spec{}, ""); apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("an empty spec: %v, want VALIDATION", err)
	}
	spec := Spec{Scope: ScopeDatabase, Content: ContentAll, Format: FormatPlain}
	if _, err := s.Prepare(context.Background(), spec, ""); !errors.Is(err, model.ErrPasswordRequired) {
		t.Errorf("err = %v", err)
	}
	if _, err := s.Tools(context.Background(), "x", "", ""); !errors.Is(err, model.ErrPasswordRequired) {
		t.Errorf("err = %v", err)
	}
}
