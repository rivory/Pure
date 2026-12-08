package migrations

import (
	"strings"
	"testing"
	"testing/fstest"
)

func fsOf(files map[string]string) fstest.MapFS {
	m := fstest.MapFS{}
	for name, body := range files {
		m[name] = &fstest.MapFile{Data: []byte(body)}
	}
	return m
}

func TestEmbeddedMigrationsLoad(t *testing.T) {
	steps := Steps()
	if len(steps) < 1 {
		t.Fatal("no embedded migrations")
	}
	if !strings.Contains(steps[0], "CREATE TABLE connections") {
		t.Errorf("migration 0001 is not the initial schema")
	}
}

func TestLoadOrdersAndValidates(t *testing.T) {
	steps, err := Load(fsOf(map[string]string{
		"0002_second.sql": "SELECT 2;",
		"0001_first.sql":  "SELECT 1;",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if len(steps) != 2 || steps[0] != "SELECT 1;" || steps[1] != "SELECT 2;" {
		t.Errorf("steps = %q, want the two files in numeric order", steps)
	}

	bad := map[string]map[string]string{
		"gap":         {"0001_a.sql": "SELECT 1;", "0003_c.sql": "SELECT 3;"},
		"duplicate":   {"0001_a.sql": "SELECT 1;", "0001_b.sql": "SELECT 2;"},
		"starts at 2": {"0002_a.sql": "SELECT 1;"},
		"bad name":    {"0001_a.sql": "SELECT 1;", "second.sql": "SELECT 2;"},
		"empty":       {"0001_a.sql": "  \n"},
		"none":        {},
	}
	for name, files := range bad {
		if _, err := Load(fsOf(files)); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}
