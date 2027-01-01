package conn

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"pureSQL/internal/apperr"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest/tlsfake"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"
)

// These tests need no PostgreSQL server: they use offlineService, or tlsfake
// when a connection must really be opened.

// spySecrets counts what the service asks of the keychain, and can fail a Set.
type spySecrets struct {
	secrets.Store
	gets, sets, deletes int
	setErr              error
}

func (s *spySecrets) Get(id string) (string, error) { s.gets++; return s.Store.Get(id) }
func (s *spySecrets) Set(id, pw string) error {
	s.sets++
	if s.setErr != nil {
		return s.setErr
	}
	return s.Store.Set(id, pw)
}
func (s *spySecrets) Delete(id string) error { s.deletes++; return s.Store.Delete(id) }

// spyService returns an offline service whose keychain is a spySecrets.
func spyService(t *testing.T) (*Service, *spySecrets) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	spy := &spySecrets{Store: newKeychain()}
	svc := New(st, spy)
	svc.testConn = func(_ context.Context, _ model.Connection) error { return nil }

	return svc, spy
}

func noKeychainService(t *testing.T) (*Service, secrets.Store) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	sec := secrets.NewMemory() // says it does not persist
	svc := New(st, sec)
	svc.testConn = func(_ context.Context, _ model.Connection) error { return nil }

	return svc, sec
}

func TestAddReturnsTheSavedConnectionAndKeepsPasswordForTheSession(t *testing.T) {
	svc, spy := spyService(t)
	in := newConn("c", "")
	in.SavePassword = false

	saved, err := svc.Add(bg, in, creds("typed"))
	if err != nil {
		t.Fatal(err)
	}
	if saved.Name != "c" || saved.ID != 1 || saved.Uuid.String() == "" || saved.SavePassword || saved.Password != "" {
		t.Errorf("saved = %+v", saved)
	}
	if spy.sets != 0 {
		t.Errorf("a password that is not saved went to the keychain (%d sets)", spy.sets)
	}

	// This session can use it, and it is in the list.
	resolved, err := svc.Resolve(bg, saved.Uuid.String())
	if err != nil || resolved.Password != "typed" {
		t.Errorf("Resolve = %q, %v", resolved.Password, err)
	}
	if got, _ := svc.List(bg); len(got) != 1 || got[0].SavePassword {
		t.Errorf("list = %+v", got)
	}

	// A new run does not know it.
	restarted := New(svc.store, spy)
	if _, err := restarted.Resolve(bg, saved.Uuid.String()); !errors.Is(err, ErrPasswordRequired) {
		t.Errorf("after a restart: err = %v, want ErrPasswordRequired", err)
	}
}

func TestAddWithSaveWritesTheKeychainOnce(t *testing.T) {
	svc, spy := spyService(t)

	saved, err := svc.Add(bg, newConn("c", ""), creds("pw"))
	if err != nil {
		t.Fatal(err)
	}
	if !saved.SavePassword || spy.sets != 1 {
		t.Errorf("SavePassword = %v, sets = %d", saved.SavePassword, spy.sets)
	}
	if got, _ := spy.Store.Get(saved.Uuid.String()); got != "pw" {
		t.Errorf("keychain = %q", got)
	}
}

func TestSavePasswordIsTurnedOffWithoutAKeychain(t *testing.T) {
	svc, sec := noKeychainService(t)
	if svc.KeychainAvailable() {
		t.Fatal("KeychainAvailable on a store that does not persist")
	}

	saved, err := svc.Add(bg, newConn("c", ""), creds("pw")) // asks to save
	if err != nil {
		t.Fatal(err)
	}
	if saved.SavePassword {
		t.Error("the returned connection says the password is saved")
	}
	if _, err := sec.Get(saved.Uuid.String()); !errors.Is(err, secrets.ErrNotFound) {
		t.Errorf("a store that does not persist was written: %v", err)
	}
	if got, _ := svc.List(bg); got[0].SavePassword {
		t.Error("List says the password is saved")
	}

	// Update does the same.
	edit := saved
	edit.SavePassword = true
	if err := svc.Update(bg, edit, creds("new")); err != nil {
		t.Fatal(err)
	}
	if got, _ := svc.List(bg); got[0].SavePassword {
		t.Error("Update saved the flag without a keychain")
	}
}

func TestKeychainAvailable(t *testing.T) {
	svc, _ := spyService(t)
	if !svc.KeychainAvailable() {
		t.Error("false with a keychain")
	}
	if Unavailable(errors.New("disk")).KeychainAvailable() {
		t.Error("true for a service that could not start")
	}
}

func TestUpdateTurnsSavingOnAndOff(t *testing.T) {
	svc, spy := spyService(t)
	in := newConn("c", "")
	in.SavePassword = false
	saved, _ := svc.Add(bg, in, creds("pw"))
	id := saved.Uuid.String()

	// Off to on, typing the password: it is written.
	on := saved
	on.SavePassword = true
	if err := svc.Update(bg, on, creds("pw")); err != nil {
		t.Fatal(err)
	}
	if got, _ := spy.Store.Get(id); got != "pw" {
		t.Errorf("keychain = %q after turning saving on", got)
	}

	// On to off: the entry is removed, and this session still has the password.
	off := on
	off.SavePassword = false
	if err := svc.Update(bg, off, creds("")); err != nil {
		t.Fatal(err)
	}
	if _, err := spy.Store.Get(id); !errors.Is(err, secrets.ErrNotFound) {
		t.Errorf("the keychain entry stayed: %v", err)
	}
	if got, err := svc.Resolve(bg, id); err != nil || got.Password != "pw" {
		t.Errorf("Resolve = %q, %v", got.Password, err)
	}
	if got, _ := svc.List(bg); got[0].SavePassword {
		t.Error("the flag stayed on")
	}
}

func TestUpdateKeychainFailureChangesNothing(t *testing.T) {
	svc, spy := spyService(t)
	in := newConn("c", "")
	in.SavePassword = false
	saved, _ := svc.Add(bg, in, creds("pw"))

	spy.setErr = errors.New("keychain locked")
	on := saved
	on.SavePassword, on.Name = true, "renamed"
	if err := svc.Update(bg, on, creds("pw")); err == nil {
		t.Fatal("the failure was swallowed")
	}

	got, _ := svc.List(bg)
	if got[0].SavePassword || got[0].Name != "c" {
		t.Errorf("the row changed: %+v", got[0])
	}
}

func TestPasswordIsReadFromTheKeychainOncePerRun(t *testing.T) {
	svc, spy := spyService(t)
	saved := save(t, svc, newConn("c", "pw"))
	restarted := New(svc.store, spy)
	spy.gets = 0

	for range 3 {
		got, err := restarted.Resolve(bg, saved.Uuid.String())
		if err != nil || got.Password != "pw" {
			t.Fatalf("Resolve = %q, %v", got.Password, err)
		}
	}
	if spy.gets != 1 {
		t.Errorf("%d keychain reads, want 1", spy.gets)
	}
}

func TestCloseForgetsTheSessionPasswords(t *testing.T) {
	svc, _ := spyService(t)
	in := newConn("c", "")
	in.SavePassword = false
	saved, _ := svc.Add(bg, in, creds("pw"))

	svc.Close()

	if _, err := svc.Resolve(bg, saved.Uuid.String()); !errors.Is(err, ErrPasswordRequired) {
		t.Errorf("err = %v, want ErrPasswordRequired", err)
	}
}

func TestForgetRemovesEverythingKept(t *testing.T) {
	svc, spy := spyService(t)
	saved := save(t, svc, newConn("c", "pw"))
	id := saved.Uuid.String()
	if _, err := svc.Resolve(bg, id); err != nil { // fills the session
		t.Fatal(err)
	}

	if err := svc.forget(id); err != nil {
		t.Fatal(err)
	}
	if _, err := spy.Store.Get(id); !errors.Is(err, secrets.ErrNotFound) {
		t.Errorf("keychain entry stayed: %v", err)
	}
	if _, ok := svc.sessionGet(id); ok {
		t.Error("session password stayed")
	}
}

func TestSetActiveWithoutAPasswordIsPasswordRequired(t *testing.T) {
	svc, _ := spyService(t)
	in := newConn("c", "")
	in.SavePassword = false
	saved, _ := svc.Add(bg, in, creds("pw"))
	restarted := New(svc.store, svc.secrets)

	err := restarted.SetActive(bg, saved)

	if !errors.Is(err, ErrPasswordRequired) || apperr.From(err).Code != apperr.CodePasswordRequired {
		t.Errorf("err = %v, want PASSWORD_REQUIRED", err)
	}
}

// fakeServerConn saves a connection to the fake server in svc.
func fakeServerConn(t *testing.T, svc *Service, srv *tlsfake.Server, savePassword bool) model.Connection {
	t.Helper()
	c := newConn("fake", "")
	c.Host, c.Port, c.Username, c.SSLMode = srv.Host, srv.Port, "u", "require"
	saved, err := svc.Add(bg, c, creds("")) // the server is not asked: testConn is faked
	if err != nil {
		t.Fatal(err)
	}
	if !savePassword {
		saved.SavePassword = false
		if err := svc.store.SaveConnection(bg, toStore(saved)); err != nil {
			t.Fatal(err)
		}
	}
	_ = svc.secrets.Delete(saved.Uuid.String())
	svc.sessionDelete(saved.Uuid.String())

	return saved
}

func TestConnectWithAWrongPasswordKeepsThePreviousConnection(t *testing.T) {
	good := tlsfake.StartWithPassword(t, "right")
	svc, spy := spyService(t)
	first := fakeServerConn(t, svc, good, true)
	second := fakeServerConn(t, svc, good, true)
	if err := svc.Connect(bg, first.Uuid.String(), creds("right")); err != nil {
		t.Fatal(err)
	}

	err := svc.Connect(bg, second.Uuid.String(), creds("wrong"))

	if apperr.From(err).Code != apperr.CodeAuthFailed {
		t.Errorf("err = %v, want AUTH_FAILED", err)
	}
	if active, _ := svc.Active(bg); active.Uuid != first.Uuid {
		t.Errorf("active = %v, want the first connection", active.Uuid)
	}
	if _, err := spy.Store.Get(second.Uuid.String()); !errors.Is(err, secrets.ErrNotFound) {
		t.Error("a wrong password was saved")
	}
	if _, ok := svc.sessionGet(second.Uuid.String()); ok {
		t.Error("a wrong password was kept for the session")
	}
}

func TestConnectActivatesAndSavesTheWorkingPassword(t *testing.T) {
	srv := tlsfake.StartWithPassword(t, "right")

	t.Run("a connection that saves its password gets it back in the keychain", func(t *testing.T) {
		svc, spy := spyService(t)
		saved := fakeServerConn(t, svc, srv, true)
		if err := svc.SetActive(bg, saved); !errors.Is(err, ErrPasswordRequired) {
			t.Fatalf("SetActive = %v, want ErrPasswordRequired", err)
		}

		if err := svc.Connect(bg, saved.Uuid.String(), creds("right")); err != nil {
			t.Fatal(err)
		}
		if active, _ := svc.Active(bg); active.Uuid != saved.Uuid || active.Password != "right" {
			t.Errorf("active = %+v", active)
		}
		if got, _ := spy.Store.Get(saved.Uuid.String()); got != "right" {
			t.Errorf("keychain = %q, want the password re-saved", got)
		}
		if err := svc.SetActive(bg, saved); err != nil {
			t.Errorf("SetActive after Connect: %v", err)
		}
	})

	t.Run("a connection that does not save it keeps it for the session only", func(t *testing.T) {
		svc, spy := spyService(t)
		saved := fakeServerConn(t, svc, srv, false)
		spy.sets = 0 // the setup saved it once

		if err := svc.Connect(bg, saved.Uuid.String(), creds("right")); err != nil {
			t.Fatal(err)
		}
		if spy.sets != 0 {
			t.Errorf("%d keychain writes for a password that is not saved", spy.sets)
		}
		if err := svc.SetActive(bg, saved); err != nil {
			t.Errorf("SetActive in the same session: %v", err)
		}
		restarted := New(svc.store, spy)
		if err := restarted.SetActive(bg, saved); !errors.Is(err, ErrPasswordRequired) {
			t.Errorf("after a restart: %v, want ErrPasswordRequired", err)
		}
	})

	t.Run("an unknown connection is not found", func(t *testing.T) {
		svc, _ := spyService(t)
		if err := svc.Connect(bg, "no-such-id", creds("x")); !errors.Is(err, ErrConnectionNotFound) {
			t.Errorf("err = %v, want ErrConnectionNotFound", err)
		}
	})
}
