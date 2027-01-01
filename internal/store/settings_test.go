package store

import (
	"context"
	"path/filepath"
	"testing"
)

func TestSettings(t *testing.T) {
	ctx := context.Background()
	s, err := Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	if v, err := s.Setting(ctx, PgDumpPath); v != "" || err != nil {
		t.Errorf("before it is set = %q, %v", v, err)
	}
	for _, want := range []string{"/a/pg_dump", "/b/pg_dump"} {
		if err := s.SetSetting(ctx, PgDumpPath, want); err != nil {
			t.Fatal(err)
		}
		if v, err := s.Setting(ctx, PgDumpPath); v != want || err != nil {
			t.Errorf("= %q, %v, want %q", v, err, want)
		}
	}
}
