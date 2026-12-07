package config

import (
	"path/filepath"
	"testing"
)

func TestIn(t *testing.T) {
	dir := t.TempDir()
	p := In(dir)

	if p.Dir != dir {
		t.Errorf("Dir = %q, want %q", p.Dir, dir)
	}
	if want := filepath.Join(dir, "pureSQL.db"); p.DB != want {
		t.Errorf("DB = %q, want %q", p.DB, want)
	}
	if want := filepath.Join(dir, "connection.json.bak"); p.LegacyBackup != want {
		t.Errorf("LegacyBackup = %q, want %q", p.LegacyBackup, want)
	}
}
