package conn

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
	"github.com/jackc/pgx/v5/pgxpool"
)

// These tests need no PostgreSQL server: the connection test is replaced.

const reservedPassword = "p@ss:w/rd#?%"

// offlineService returns a service on a store in dir, whose connection test
// records the connection it was given and succeeds.
func offlineService(t *testing.T, dir string) (*Service, secrets.Store, *[]model.Connection) {
	t.Helper()
	st, err := store.Open(filepath.Join(dir, "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	sec := newKeychain()
	svc := New(st, sec)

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
	return model.Connection{Name: name, Host: "db.example.com", Port: 5432, Username: "alice", Password: password, SavePassword: true}
}

func TestAddThenList(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())

	for _, name := range []string{"first", "second"} {
		if _, err := svc.Add(bg, newConn(name, "pw"), creds("pw")); err != nil {
			t.Fatal(err)
		}
	}

	got, err := svc.List(bg)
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

	got, err := svc.List(bg)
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
	if _, err := svc.Add(bg, newConn("c", "hunter2-secret"), creds("hunter2-secret")); err != nil {
		t.Fatal(err)
	}

	got, err := svc.List(bg)
	if err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(bytes.ToLower(b), []byte(`"password"`)) || bytes.Contains(b, []byte("hunter2-secret")) {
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

	if _, err := svc.Add(bg, newConn("c", ""), creds(pw)); err != nil {
		t.Fatal(err)
	}

	got, err := svc.List(bg)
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

	if _, err := svc.Add(bg, in, creds("pw")); err != nil {
		t.Fatal(err)
	}

	got, _ := svc.List(bg)
	if len(got) != 2 || got[0].Uuid == got[1].Uuid {
		t.Fatalf("connections = %+v, want two with distinct UUIDs", got)
	}
	if got[1].Type != model.Postgres {
		t.Errorf("type = %q, want postgres", got[1].Type)
	}
}

func TestAddFailedTestSavesNothing(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())
	rec := &recordingSecrets{Store: newKeychain()}
	svc.secrets = rec
	boom := errors.New("connection refused")
	svc.testConn = func(context.Context, model.Connection) error { return boom }

	if _, err := svc.Add(bg, newConn("c", ""), creds("pw")); !errors.Is(err, boom) {
		t.Fatalf("err = %v, want %v", err, boom)
	}

	if got, _ := svc.List(bg); len(got) != 0 {
		t.Errorf("saved %+v", got)
	}
	if rec.sets != 0 {
		t.Error("secret was stored")
	}
}

func TestUpdateKeepsOrPassword(t *testing.T) {
	svc, sec, tested := offlineService(t, t.TempDir())
	if _, err := svc.Add(bg, newConn("c", ""), creds("old")); err != nil {
		t.Fatal(err)
	}
	conns, _ := svc.List(bg)
	edit := conns[0]
	edit.Name = "renamed"
	edit.Host = "other.example.com"
	edit.Type = model.Mysql // the client cannot change it

	// An empty password keeps the current one, and tests with it.
	if err := svc.Update(bg, edit, creds("")); err != nil {
		t.Fatal(err)
	}
	if got, _ := sec.Get(edit.Uuid.String()); got != "old" {
		t.Errorf("secret = %q, want old", got)
	}
	if last := (*tested)[len(*tested)-1]; last.Password != "old" || last.Host != "other.example.com" {
		t.Errorf("tested %+v, want the old password on the new host", last)
	}
	after, _ := svc.List(bg)
	if len(after) != 1 || after[0].Name != "renamed" || after[0].Host != "other.example.com" || after[0].Type != model.Postgres {
		t.Errorf("connections = %+v", after)
	}
	if after[0].Uuid != edit.Uuid {
		t.Error("UUID changed")
	}

	// A new password replaces it.
	if err := svc.Update(bg, edit, creds("new")); err != nil {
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
	if _, err := svc.Add(bg, newConn("c", ""), creds("old")); err != nil {
		t.Fatal(err)
	}
	conns, _ := svc.List(bg)
	edit := conns[0]
	edit.Name = "renamed"
	svc.testConn = func(context.Context, model.Connection) error { return errors.New("nope") }

	if err := svc.Update(bg, edit, creds("new")); err == nil {
		t.Fatal("update succeeded")
	}
	after, _ := svc.List(bg)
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
	if err := svc.store.DeleteConnection(bg, in.Uuid.String()); err != nil {
		t.Fatal(err)
	}

	if err := svc.Update(bg, in, creds("pw")); !errors.Is(err, ErrConnectionNotFound) {
		t.Errorf("err = %v, want ErrConnectionNotFound", err)
	}
}

// When the secret is gone (no keyring, a restart), editing without typing the
// password still works, and no empty password is written in its place: the
// user is asked for it the next time.
func TestUpdateWithoutSecretAndEmptyPassword(t *testing.T) {
	svc, sec, _ := offlineService(t, t.TempDir())
	saved := save(t, svc, newConn("c", "x"))
	if err := sec.Delete(saved.Uuid.String()); err != nil {
		t.Fatal(err)
	}

	if err := svc.Update(bg, saved, creds("")); err != nil {
		t.Fatalf("edit after a restart: %v", err)
	}
	if _, err := sec.Get(saved.Uuid.String()); !errors.Is(err, secrets.ErrNotFound) {
		t.Errorf("secret = %v, want none stored", err)
	}
	// The server accepted the empty password, so it is the password of this
	// session; after a restart (a new service) it is unknown again.
	if err := svc.SetActive(bg, saved); errors.Is(err, ErrPasswordRequired) {
		t.Errorf("SetActive = %v, want the empty password tried", err)
	}
	restarted := New(svc.store, sec)
	if err := restarted.SetActive(bg, saved); !errors.Is(err, ErrPasswordRequired) {
		t.Errorf("after a restart: SetActive = %v, want ErrPasswordRequired", err)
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

	err := svc.SetActive(bg, saved)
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

// The client only supplies the UUID: an unknown one is not found, and the
// settings and password the client sent with it are never used.
func TestSetActiveConnectionUnknownUUID(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())

	for name, conn := range map[string]model.Connection{
		"nil UUID":     {},
		"unknown UUID": {Uuid: uuid.New(), Host: "203.0.113.1", Password: "sent-by-client"},
	} {
		if err := svc.SetActive(bg, conn); !errors.Is(err, ErrConnectionNotFound) {
			t.Errorf("%s: err = %v, want ErrConnectionNotFound", name, err)
		}
	}
}

func TestResolveUsesSecretsAndEscapes(t *testing.T) {
	svc, sec, _ := offlineService(t, t.TempDir())
	if _, err := svc.Add(bg, newConn("c", ""), creds(reservedPassword)); err != nil {
		t.Fatal(err)
	}
	conns, _ := svc.List(bg)
	id := conns[0].Uuid.String()

	if got, err := sec.Get(id); err != nil || got != reservedPassword {
		t.Fatalf("secret = %q, %v", got, err)
	}

	full, err := svc.Resolve(bg, id)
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

func TestResolveMissing(t *testing.T) {
	svc, sec, _ := offlineService(t, t.TempDir())
	saved := save(t, svc, newConn("c", "x"))
	_ = sec.Delete(saved.Uuid.String())

	if _, err := svc.Resolve(bg, saved.Uuid.String()); !errors.Is(err, ErrPasswordRequired) {
		t.Errorf("err = %v, want ErrPasswordRequired", err)
	}
	if _, err := svc.Resolve(bg, "not-a-connection"); !errors.Is(err, ErrConnectionNotFound) {
		t.Errorf("err = %v, want ErrConnectionNotFound", err)
	}
}

func TestUnavailableService(t *testing.T) {
	cause := errors.New("disk is full")
	svc := Unavailable(cause)

	calls := map[string]func() error{
		"ListConnections": func() error { _, err := svc.List(bg); return err },
		"AddConnection": func() error {
			_, err := svc.Add(bg, model.Connection{}, creds(""))
			return err
		},
		"UpdateConnection": func() error {
			return svc.Update(bg, model.Connection{}, creds(""))
		},
		"Duplicate":           func() error { _, err := svc.Duplicate(bg, "x"); return err },
		"TrustSSHHost":        func() error { return svc.TrustSSHHost("h:22", "x") },
		"TestSaved":           func() error { return svc.TestSaved(bg, "x") },
		"SetActiveConnection": func() error { return svc.SetActive(bg, model.Connection{}) },
		"Resolve":             func() error { _, err := svc.Resolve(bg, "x"); return err },
		"Active":              func() error { _, err := svc.Active(bg); return err },
		"WithPool": func() error {
			return svc.WithPool(bg, model.Connection{}, "postgres", func(*pgxpool.Pool) error { return nil })
		},
	}
	for name, call := range calls {
		err := call()
		if !errors.Is(err, ErrUnavailable) || !errors.Is(err, cause) {
			t.Errorf("%s: err = %v, want ErrUnavailable wrapping the cause", name, err)
		}
	}

	svc.Close() // must not panic
}
