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
	if want := filepath.Join(dir, "pureSQL.log"); p.Log != want {
		t.Errorf("Log = %q, want %q", p.Log, want)
	}
	if want := filepath.Join(dir, "known_hosts"); p.KnownHosts != want {
		t.Errorf("KnownHosts = %q, want %q", p.KnownHosts, want)
	}
	// A test must not read the user's own file.
	if p.UserKnownHosts != "" {
		t.Errorf("UserKnownHosts = %q, want none", p.UserKnownHosts)
	}
}
