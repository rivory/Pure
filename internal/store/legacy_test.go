package store

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pureSQL/internal/secrets"
)

const (
	trickyPassword = "p@ss:w/rd#?%"
	uuidA          = "11111111-1111-4111-8111-111111111111"
	uuidB          = "22222222-2222-4222-8222-222222222222"
)

// legacyFixture is the shape of the old backend connection.json.
var legacyFixture = `[
  {"id":1,"uuid":"` + uuidA + `","name":"local","type":"postgres","host":"localhost","port":5432,"username":"me","password":"` + trickyPassword + `"},
  {"id":2,"uuid":"` + uuidB + `","name":"staging","type":"postgres","host":"db.example.com","port":6543,"username":"app","password":""}
]`

type legacyEnv struct {
	s                *Store
	path, backupPath string
}

func newLegacyEnv(t *testing.T, content string) legacyEnv {
	t.Helper()

	dir := t.TempDir()
	e := legacyEnv{
		s:          openTemp(t),
		path:       filepath.Join(dir, "connection.json"),
		backupPath: filepath.Join(dir, "connection.json.bak"),
	}
	if err := os.WriteFile(e.path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}

	return e
}

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// failingSecrets fails Set from the n-th call on (1-based).
type failingSecrets struct {
	secrets.Store
	failOn int
	calls  int
}

func (f *failingSecrets) Set(id, password string) error {
	f.calls++
	if f.calls >= f.failOn {
		return errors.New("keychain locked")
	}
	return f.Store.Set(id, password)
}

func TestImportLegacyJSON(t *testing.T) {
	e := newLegacyEnv(t, legacyFixture)
	sec := secrets.NewMemory()
	ctx := context.Background()

	n, err := e.s.ImportLegacyJSON(ctx, e.path, e.backupPath, sec)
	if err != nil || n != 2 {
		t.Fatalf("import = %d, %v; want 2, nil", n, err)
	}

	conns, err := e.s.ListConnections(ctx)
	if err != nil || len(conns) != 2 {
		t.Fatalf("list = %+v, %v", conns, err)
	}
	a, b := conns[0], conns[1]
	if a.ID != uuidA || a.Name != "local" || a.Type != "postgres" || a.Host != "localhost" || a.Port != 5432 || a.Username != "me" {
		t.Errorf("first = %+v", a)
	}
	if b.ID != uuidB || b.Name != "staging" || b.Host != "db.example.com" || b.Port != 6543 || b.Username != "app" {
		t.Errorf("second = %+v", b)
	}

	if got, err := sec.Get(uuidA); err != nil || got != trickyPassword {
		t.Errorf("secret A = %q, %v; want %q", got, err, trickyPassword)
	}
	if _, err := sec.Get(uuidB); !errors.Is(err, secrets.ErrNotFound) {
		t.Errorf("empty password must not be stored: err = %v", err)
	}

	if exists(e.path) {
		t.Error("original file still exists")
	}
	if exists(e.backupPath) {
		t.Error("backup file still exists")
	}

}

func TestImportLegacyJSONMissingFile(t *testing.T) {
	s := openTemp(t)
	dir := t.TempDir()
	backup := filepath.Join(dir, "connection.json.bak")

	n, err := s.ImportLegacyJSON(context.Background(), filepath.Join(dir, "connection.json"), backup, secrets.NewMemory())
	if err != nil || n != 0 {
		t.Fatalf("import = %d, %v; want 0, nil", n, err)
	}
	if exists(backup) {
		t.Error("backup created although there was nothing to import")
	}
}

func TestImportLegacyJSONTwiceIsNoop(t *testing.T) {
	e := newLegacyEnv(t, legacyFixture)
	sec := secrets.NewMemory()
	ctx := context.Background()

	if _, err := e.s.ImportLegacyJSON(ctx, e.path, e.backupPath, sec); err != nil {
		t.Fatal(err)
	}
	n, err := e.s.ImportLegacyJSON(ctx, e.path, e.backupPath, sec)
	if err != nil || n != 0 {
		t.Fatalf("second import = %d, %v; want 0, nil", n, err)
	}
	if conns, _ := e.s.ListConnections(ctx); len(conns) != 2 {
		t.Fatalf("connections after second import: %d, want 2", len(conns))
	}
}

func TestImportLegacyJSONRetryDoesNotDuplicate(t *testing.T) {
	// The original is kept after a failed attempt; importing it again must
	// upsert by UUID rather than duplicate.
	e := newLegacyEnv(t, legacyFixture)
	ctx := context.Background()

	if err := e.s.SaveConnection(ctx, Connection{ID: uuidA, Name: "stale"}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.ImportLegacyJSON(ctx, e.path, e.backupPath, secrets.NewMemory()); err != nil {
		t.Fatal(err)
	}

	conns, _ := e.s.ListConnections(ctx)
	if len(conns) != 2 || conns[0].ID != uuidA || conns[0].Name != "local" {
		t.Fatalf("connections = %+v", conns)
	}
}

func TestImportLegacyJSONFailureKeepsFilesAndRollsBack(t *testing.T) {
	e := newLegacyEnv(t, legacyFixture)
	inner := secrets.NewMemory()
	// Both connections need a password so the second Set is reached.
	content := strings.Replace(legacyFixture, `"password":""`, `"password":"second"`, 1)
	if err := os.WriteFile(e.path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	sec := &failingSecrets{Store: inner, failOn: 2}
	ctx := context.Background()

	n, err := e.s.ImportLegacyJSON(ctx, e.path, e.backupPath, sec)
	if err == nil {
		t.Fatal("expected error")
	}
	if n != 0 {
		t.Errorf("n = %d, want 0", n)
	}
	if strings.Contains(err.Error(), trickyPassword) || strings.Contains(err.Error(), "second") {
		t.Errorf("error leaks a password: %v", err)
	}

	got, rerr := os.ReadFile(e.path)
	if rerr != nil || string(got) != content {
		t.Errorf("original not intact: %v", rerr)
	}
	bak, rerr := os.ReadFile(e.backupPath)
	if rerr != nil || string(bak) != content {
		t.Errorf("backup not intact: %v", rerr)
	}
	if fi, _ := os.Stat(e.backupPath); fi != nil && fi.Mode().Perm() != 0o600 && os.PathSeparator == '/' {
		t.Errorf("backup mode = %v, want 0600", fi.Mode().Perm())
	}

	if conns, _ := e.s.ListConnections(ctx); len(conns) != 0 {
		t.Errorf("partial rows left behind: %+v", conns)
	}

	// A retry with a working secret store succeeds from the kept file.
	sec.failOn = 1 << 30
	n, err = e.s.ImportLegacyJSON(ctx, e.path, e.backupPath, sec)
	if err != nil || n != 2 {
		t.Fatalf("retry = %d, %v; want 2, nil", n, err)
	}
	if exists(e.path) || exists(e.backupPath) {
		t.Error("files remain after successful retry")
	}
}

func TestImportLegacyJSONInvalidJSONKeepsFile(t *testing.T) {
	e := newLegacyEnv(t, `{not json`)

	if _, err := e.s.ImportLegacyJSON(context.Background(), e.path, e.backupPath, secrets.NewMemory()); err == nil {
		t.Fatal("expected error")
	}
	if !exists(e.path) {
		t.Error("original removed after a failed import")
	}
}

func TestImportLegacyJSONGeneratesMissingUUID(t *testing.T) {
	e := newLegacyEnv(t, `[{"id":1,"name":"old","type":"postgres","host":"h","port":1,"username":"u","password":"pw"}]`)
	sec := secrets.NewMemory()
	ctx := context.Background()

	if n, err := e.s.ImportLegacyJSON(ctx, e.path, e.backupPath, sec); err != nil || n != 1 {
		t.Fatalf("import = %d, %v", n, err)
	}

	conns, _ := e.s.ListConnections(ctx)
	if len(conns) != 1 || len(conns[0].ID) != 36 {
		t.Fatalf("connections = %+v", conns)
	}
	if got, err := sec.Get(conns[0].ID); err != nil || got != "pw" {
		t.Errorf("secret = %q, %v", got, err)
	}
}

func TestImportLegacyJSONOverwritesExistingBackup(t *testing.T) {
	e := newLegacyEnv(t, legacyFixture)
	if err := os.WriteFile(e.backupPath, []byte("stale"), 0o644); err != nil {
		t.Fatal(err)
	}

	if _, err := e.s.ImportLegacyJSON(context.Background(), e.path, e.backupPath, secrets.NewMemory()); err != nil {
		t.Fatal(err)
	}
	if exists(e.path) || exists(e.backupPath) {
		t.Error("files remain after successful import")
	}
}
