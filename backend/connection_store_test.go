package backend

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pureSQL/internal/model"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// These tests need no PostgreSQL server: the connection test is replaced.

const reservedPassword = "p@ss:w/rd#?%"

// offlineService returns a service on a store in dir, whose connection test
// records the connection it was given and succeeds.
func offlineService(t *testing.T, dir string) (*ConnectionService, secrets.Store, *[]model.Connection) {
	t.Helper()
	st, err := store.Open(filepath.Join(dir, "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	sec := secrets.NewMemory()
	svc := NewConnectionService(st, sec)

	var tested []model.Connection
	svc.testConn = func(_ context.Context, conn model.Connection) error {
		tested = append(tested, conn)
		return nil
	}

	return svc, sec, &tested
}

// recordingSecrets counts the secrets written.
type recordingSecrets struct {
	secrets.Store
	sets int
}

func (r *recordingSecrets) Set(id, password string) error {
	r.sets++
	return r.Store.Set(id, password)
}

func newConn(name, password string) model.Connection {
	return model.Connection{Name: name, Host: "db.example.com", Port: 5432, Username: "alice", Password: password}
}

func TestAddThenList(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())

	for _, name := range []string{"first", "second"} {
		if err := svc.AddConnection(newConn(name, "pw"), "pw"); err != nil {
			t.Fatal(err)
		}
	}

	got, err := svc.ListConnections()
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].Name != "first" || got[1].Name != "second" {
		t.Fatalf("connections = %+v, want first then second", got)
	}
	if got[0].ID != 1 || got[1].ID != 2 {
		t.Errorf("ids = %d, %d, want 1, 2", got[0].ID, got[1].ID)
	}
	c := got[0]
	if c.Uuid.String() == "" || c.Type != model.Postgres || c.Host != "db.example.com" || c.Port != 5432 || c.Username != "alice" {
		t.Errorf("connection = %+v", c)
	}
	if c.Password != "" {
		t.Errorf("ListConnections returned a password")
	}
}

func TestListConnectionsEmptyIsNotNull(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())

	got, err := svc.ListConnections()
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(got)
	if string(b) != "[]" {
		t.Errorf("json = %s, want []", b)
	}
}

func TestListConnectionsJSONHasNoPassword(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())
	if err := svc.AddConnection(newConn("c", "hunter2-secret"), "hunter2-secret"); err != nil {
		t.Fatal(err)
	}

	got, err := svc.ListConnections()
	if err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(bytes.ToLower(b), []byte("password")) || bytes.Contains(b, []byte("hunter2-secret")) {
		t.Errorf("JSON leaks the password: %s", b)
	}

	// The password is not decoded from the frontend either.
	var in model.Connection
	if err := json.Unmarshal([]byte(`{"name":"x","password":"sent-by-client"}`), &in); err != nil {
		t.Fatal(err)
	}
	if in.Password != "" {
		t.Error("password was decoded from JSON")
	}
}

func TestAddStoresPasswordInSecretsOnly(t *testing.T) {
	dir := t.TempDir()
	svc, sec, tested := offlineService(t, dir)
	const pw = "needle-7f3a91"

	if err := svc.AddConnection(newConn("c", ""), pw); err != nil {
		t.Fatal(err)
	}

	got, err := svc.ListConnections()
	if err != nil || len(got) != 1 {
		t.Fatalf("list: %v, %v", got, err)
	}
	stored, err := sec.Get(got[0].Uuid.String())
	if err != nil || stored != pw {
		t.Errorf("secret = %q, %v, want %q", stored, err, pw)
	}
	if len(*tested) != 1 || (*tested)[0].Password != pw {
		t.Errorf("connection test got %+v, want password %q", *tested, pw)
	}

	// No file of the application database, including the WAL, holds it.
	files := 0
	err = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		files++
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if bytes.Contains(b, []byte(pw)) {
			t.Errorf("%s contains the password", path)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if files == 0 {
		t.Fatal("no database file found")
	}
}

func TestAddIgnoresClientUUIDAndType(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())
	in := newConn("c", "")
	in.Type = model.Mysql
	in.Uuid = save(t, svc, newConn("other", "x")).Uuid // an existing id

	if err := svc.AddConnection(in, "pw"); err != nil {
		t.Fatal(err)
	}

	got, _ := svc.ListConnections()
	if len(got) != 2 || got[0].Uuid == got[1].Uuid {
		t.Fatalf("connections = %+v, want two with distinct UUIDs", got)
	}
	if got[1].Type != model.Postgres {
		t.Errorf("type = %q, want postgres", got[1].Type)
	}
}

func TestAddFailedTestSavesNothing(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())
	rec := &recordingSecrets{Store: secrets.NewMemory()}
	svc.secrets = rec
	boom := errors.New("connection refused")
	svc.testConn = func(context.Context, model.Connection) error { return boom }

	if err := svc.AddConnection(newConn("c", ""), "pw"); !errors.Is(err, boom) {
		t.Fatalf("err = %v, want %v", err, boom)
	}

	if got, _ := svc.ListConnections(); len(got) != 0 {
		t.Errorf("saved %+v", got)
	}
	if rec.sets != 0 {
		t.Error("secret was stored")
	}
}

func TestUpdateKeepsOrPassword(t *testing.T) {
	svc, sec, tested := offlineService(t, t.TempDir())
	if err := svc.AddConnection(newConn("c", ""), "old"); err != nil {
		t.Fatal(err)
	}
	conns, _ := svc.ListConnections()
	edit := conns[0]
	edit.Name = "renamed"
	edit.Host = "other.example.com"
	edit.Type = model.Mysql // the client cannot change it

	// An empty password keeps the current one, and tests with it.
	if err := svc.UpdateConnection(edit, ""); err != nil {
		t.Fatal(err)
	}
	if got, _ := sec.Get(edit.Uuid.String()); got != "old" {
		t.Errorf("secret = %q, want old", got)
	}
	if last := (*tested)[len(*tested)-1]; last.Password != "old" || last.Host != "other.example.com" {
		t.Errorf("tested %+v, want the old password on the new host", last)
	}
	after, _ := svc.ListConnections()
	if len(after) != 1 || after[0].Name != "renamed" || after[0].Host != "other.example.com" || after[0].Type != model.Postgres {
		t.Errorf("connections = %+v", after)
	}
	if after[0].Uuid != edit.Uuid {
		t.Error("UUID changed")
	}

	// A new password replaces it.
	if err := svc.UpdateConnection(edit, "new"); err != nil {
		t.Fatal(err)
	}
	if got, _ := sec.Get(edit.Uuid.String()); got != "new" {
		t.Errorf("secret = %q, want new", got)
	}
	if last := (*tested)[len(*tested)-1]; last.Password != "new" {
		t.Errorf("tested password %q, want new", last.Password)
	}
}

func TestUpdateFailedTestChangesNothing(t *testing.T) {
	svc, sec, _ := offlineService(t, t.TempDir())
	if err := svc.AddConnection(newConn("c", ""), "old"); err != nil {
		t.Fatal(err)
	}
	conns, _ := svc.ListConnections()
	edit := conns[0]
	edit.Name = "renamed"
	svc.testConn = func(context.Context, model.Connection) error { return errors.New("nope") }

	if err := svc.UpdateConnection(edit, "new"); err == nil {
		t.Fatal("update succeeded")
	}
	after, _ := svc.ListConnections()
	if after[0].Name != "c" {
		t.Errorf("name = %q, want c", after[0].Name)
	}
	if got, _ := sec.Get(edit.Uuid.String()); got != "old" {
		t.Errorf("secret = %q, want old", got)
	}
}

func TestUpdateUnknownConnection(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())
	in := newConn("c", "")
	in.Uuid = save(t, svc, newConn("x", "")).Uuid
	if err := svc.store.DeleteConnection(context.Background(), in.Uuid.String()); err != nil {
		t.Fatal(err)
	}

	if err := svc.UpdateConnection(in, "pw"); !errors.Is(err, ErrConnectionNotFound) {
		t.Errorf("err = %v, want ErrConnectionNotFound", err)
	}
}

// Without a keyring the secret is gone after a restart.
func TestUpdateWithoutSecretAndEmptyPassword(t *testing.T) {
	svc, sec, _ := offlineService(t, t.TempDir())
	saved := save(t, svc, newConn("c", "x"))
	if err := sec.Delete(saved.Uuid.String()); err != nil {
		t.Fatal(err)
	}

	if err := svc.UpdateConnection(saved, ""); err != nil {
		t.Fatalf("edit after a restart: %v", err)
	}
	if _, err := sec.Get(saved.Uuid.String()); err != nil {
		t.Errorf("secret not stored: %v", err)
	}
}

func TestSetActiveConnectionWithoutSecret(t *testing.T) {
	svc, sec, _ := offlineService(t, t.TempDir())
	saved := save(t, svc, newConn("c", "x"))
	if err := sec.Delete(saved.Uuid.String()); err != nil {
		t.Fatal(err)
	}
	// If it tried to connect it would hang on this address instead of failing.
	saved.Host = "203.0.113.1"

	err := svc.SetActiveConnection(saved)
	if !errors.Is(err, ErrPasswordRequired) {
		t.Fatalf("err = %v, want ErrPasswordRequired", err)
	}
	if !strings.Contains(err.Error(), "password required") {
		t.Errorf("message = %q", err)
	}
	if svc.active != nil {
		t.Error("a connection became active")
	}
}

// The client only supplies the UUID: an unknown one has no secret.
func TestSetActiveConnectionUnknownUUID(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())

	for name, conn := range map[string]model.Connection{
		"nil UUID":     {},
		"unknown UUID": {Uuid: uuid.New(), Host: "203.0.113.1", Password: "sent-by-client"},
	} {
		if err := svc.SetActiveConnection(conn); !errors.Is(err, ErrPasswordRequired) {
			t.Errorf("%s: err = %v, want ErrPasswordRequired", name, err)
		}
	}
}

func TestConnectionWithPasswordUsesSecretsAndEscapes(t *testing.T) {
	svc, sec, _ := offlineService(t, t.TempDir())
	if err := svc.AddConnection(newConn("c", ""), reservedPassword); err != nil {
		t.Fatal(err)
	}
	conns, _ := svc.ListConnections()
	id := conns[0].Uuid.String()

	if got, err := sec.Get(id); err != nil || got != reservedPassword {
		t.Fatalf("secret = %q, %v", got, err)
	}

	full, err := svc.connectionWithPassword(id)
	if err != nil {
		t.Fatal(err)
	}
	if full.Password != reservedPassword {
		t.Fatalf("password = %q", full.Password)
	}
	cfg, err := pgx.ParseConfig(full.GetDSN())
	if err != nil {
		t.Fatalf("DSN %q: %v", full.GetDSN(), err)
	}
	if cfg.Password != reservedPassword || cfg.User != "alice" || cfg.Host != "db.example.com" {
		t.Errorf("parsed %q / %q @ %s", cfg.User, cfg.Password, cfg.Host)
	}
}

func TestConnectionWithPasswordMissing(t *testing.T) {
	svc, sec, _ := offlineService(t, t.TempDir())
	saved := save(t, svc, newConn("c", "x"))
	_ = sec.Delete(saved.Uuid.String())

	if _, err := svc.connectionWithPassword(saved.Uuid.String()); !errors.Is(err, ErrPasswordRequired) {
		t.Errorf("err = %v, want ErrPasswordRequired", err)
	}
	if _, err := svc.Query(saved.Uuid.String(), "SELECT 1"); !errors.Is(err, ErrPasswordRequired) {
		t.Errorf("Query err = %v, want ErrPasswordRequired", err)
	}
	if _, err := svc.Query("not-a-connection", "SELECT 1"); !errors.Is(err, ErrConnectionNotFound) {
		t.Errorf("Query err = %v, want ErrConnectionNotFound", err)
	}
}

func TestUnavailableService(t *testing.T) {
	cause := errors.New("disk is full")
	svc := NewUnavailable(cause)

	calls := map[string]func() error{
		"ListConnections": func() error { _, err := svc.ListConnections(); return err },
		"AddConnection":   func() error { return svc.AddConnection(model.Connection{}, "") },
		"UpdateConnection": func() error {
			return svc.UpdateConnection(model.Connection{}, "")
		},
		"SetActiveConnection": func() error { return svc.SetActiveConnection(model.Connection{}) },
		"Query":               func() error { _, err := svc.Query("x", "SELECT 1"); return err },
		"ListTables":          func() error { _, err := svc.ListTables("x"); return err },
		"GetTableInfo":        func() error { _, err := svc.GetTableInfo("x"); return err },
	}
	for name, call := range calls {
		err := call()
		if !errors.Is(err, ErrUnavailable) || !errors.Is(err, cause) {
			t.Errorf("%s: err = %v, want ErrUnavailable wrapping the cause", name, err)
		}
	}

	Close(svc) // must not panic
}
