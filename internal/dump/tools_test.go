package dump

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
)

func TestMain(m *testing.M) {
	versionTimeout = 2 * time.Minute
	os.Exit(m.Run())
}

// script writes a program of the test. It needs a shell.
func script(t *testing.T, path, text string) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the program of this test is a shell script")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+text), 0o700); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestInspect(t *testing.T) {
	dir := t.TempDir()
	for _, tc := range []struct {
		says    string
		version string
		major   int
	}{
		{"echo 'pg_dump (PostgreSQL) 14.16 (Homebrew)'", "14.16", 14},
		{"echo 'pg_dump (PostgreSQL) 18beta1'", "18beta1", 18},
		{"echo 'pg_dump (PostgreSQL) 9.6.24'", "9.6.24", 9},
		{"echo 'pg_dump (EnterpriseDB) 17.2.0'", "17.2.0", 17},
		{"echo 'psql (PostgreSQL) 17.2'", "", 0},
		{"echo 'pg_dump (PostgreSQL) 17.2'; exit 1", "", 0},
		{"", "", 0},
	} {
		path := script(t, filepath.Join(dir, "pg_dump"), tc.says)
		got, err := Inspect(context.Background(), path)
		if tc.major == 0 {
			if e := apperr.From(err); e == nil || e.Code != apperr.CodeValidation {
				t.Errorf("%s: %v, want VALIDATION", tc.says, err)
			}
			continue
		}
		if want := (Tool{Path: path, Version: tc.version, Major: tc.major}); got != want || err != nil {
			t.Errorf("%s: %+v, %v, want %+v", tc.says, got, err, want)
		}
	}
	if _, err := Inspect(context.Background(), filepath.Join(dir, "gone")); err == nil {
		t.Error("a file that is not there was accepted")
	}
}

func TestSearch(t *testing.T) {
	dir := t.TempDir()
	one := script(t, filepath.Join(dir, "one", "pg_dump"), "")
	two := script(t, filepath.Join(dir, "two", "pg_dump"), "")
	// Another way to the first one.
	if err := os.MkdirAll(filepath.Join(dir, "link"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(one, filepath.Join(dir, "link", "pg_dump")); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", strings.Join([]string{
		"relative", filepath.Join(dir, "one"), filepath.Join(dir, "link"), filepath.Join(dir, "empty"),
	}, string(filepath.ListSeparator)))

	got := search("")
	if len(got) == 0 || got[0] != one || slices.Contains(got, filepath.Join(dir, "link", "pg_dump")) {
		t.Errorf("= %v, want %s first and no second way to it", got, one)
	}
	if got := search(two); got[0] != two || got[1] != one {
		t.Errorf("= %v, want the chosen one first", got)
	}
	if got := search(filepath.Join(dir, "gone")); got[0] != one {
		t.Errorf("= %v, want a chosen one that is gone left out", got)
	}
}

func TestPick(t *testing.T) {
	// The newest first, as inspectAll gives them.
	tools := []Tool{{"/18", "18.1", 18}, {"/17.6", "17.6", 17}, {"/17.2", "17.2", 17}, {"/16", "16.4", 16}, {"/14", "14.16", 14}}
	for _, tc := range []struct {
		name           string
		chosen         string
		server, needed int
		want           string
	}{
		{"the version of the server, its last release", "", 17, 17, "/17.6"},
		{"the next version", "", 15, 15, "/16"},
		{"the chosen one", "/18", 17, 17, "/18"},
		{"the chosen one is too old", "/14", 17, 17, "/17.6"},
		{"the chosen one is gone", "/x", 16, 16, "/16"},
		{"all too old", "", 19, 19, ""},
		{"the certificate asks for more than the server", "", 14, 16, "/16"},
	} {
		got := pick(tools, tc.chosen, tc.server, tc.needed)
		if got == nil && tc.want == "" {
			continue
		}
		if got == nil || got.Path != tc.want {
			t.Errorf("%s: %v, want %s", tc.name, got, tc.want)
		}
	}
}

func TestInspectAllSortsAndDropsTheRest(t *testing.T) {
	dir := t.TempDir()
	old := script(t, filepath.Join(dir, "a"), "echo 'pg_dump (PostgreSQL) 17.2'")
	other := script(t, filepath.Join(dir, "b"), "echo hello")
	recent := script(t, filepath.Join(dir, "c"), "echo 'pg_dump (PostgreSQL) 17.10'")
	got := inspectAll(context.Background(), []string{old, other, recent})
	if len(got) != 2 || got[0].Path != recent || got[1].Path != old {
		t.Errorf("= %+v", got)
	}
}

func TestInstallCommand(t *testing.T) {
	libpq := []Tool{{"/usr/local/opt/libpq/bin/pg_dump", "16.1", 16}}
	for _, tc := range []struct {
		goos   string
		debian bool
		found  []Tool
		want   string
	}{
		{"darwin", false, nil, "brew install libpq"},
		{"darwin", false, libpq, "brew upgrade libpq"},
		{"linux", true, nil, "sudo apt install postgresql-client-17"},
		{"linux", false, nil, ""},
		{"windows", false, nil, ""},
	} {
		if got := installCommand(tc.goos, tc.debian, 17, tc.found); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.goos, got, tc.want)
		}
	}
}
