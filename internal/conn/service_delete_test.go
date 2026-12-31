package conn

import (
	"errors"
	"testing"
	"time"

	"pureSQL/internal/pgtest/tlsfake"
	"pureSQL/internal/secrets"
)

func TestDeleteRemovesTheRowThePasswordAndThePools(t *testing.T) {
	srv := tlsfake.StartWithPassword(t, "right")
	svc, spy := spyService(t)
	saved := fakeServerConn(t, svc, srv, true)
	other := fakeServerConn(t, svc, srv, true)
	id := saved.Uuid.String()
	if err := svc.Connect(bg, id, creds("right")); err != nil { // active, session, keychain, pool
		t.Fatal(err)
	}
	if !svc.hasPool(saved.Uuid, saved.EffectiveDatabase()) {
		t.Fatal("setup: no pool")
	}

	if err := svc.Delete(bg, id); err != nil {
		t.Fatal(err)
	}

	list, _ := svc.List(bg)
	if len(list) != 1 || list[0].Uuid != other.Uuid {
		t.Errorf("list = %+v, want only the other connection", list)
	}
	if _, err := svc.Active(bg); err == nil {
		t.Error("the deleted connection is still active")
	}
	if svc.hasPool(saved.Uuid, saved.EffectiveDatabase()) {
		t.Error("its pool stayed")
	}
	if _, err := spy.Store.Get(id); !errors.Is(err, secrets.ErrNotFound) {
		t.Errorf("keychain entry stayed: %v", err)
	}
	if _, ok := svc.sessionGet(id); ok {
		t.Error("session password stayed")
	}
	if _, err := svc.Resolve(bg, id); !errors.Is(err, ErrConnectionNotFound) {
		t.Errorf("Resolve = %v, want ErrConnectionNotFound", err)
	}
}

func TestDeleteOfAnotherConnectionKeepsTheActiveOne(t *testing.T) {
	srv := tlsfake.StartWithPassword(t, "right")
	svc, _ := spyService(t)
	active := fakeServerConn(t, svc, srv, true)
	other := fakeServerConn(t, svc, srv, true)
	if err := svc.Connect(bg, active.Uuid.String(), creds("right")); err != nil {
		t.Fatal(err)
	}

	if err := svc.Delete(bg, other.Uuid.String()); err != nil {
		t.Fatal(err)
	}

	if got, err := svc.Active(bg); err != nil || got.Uuid != active.Uuid {
		t.Errorf("active = %v, %v", got.Uuid, err)
	}
}

func TestDeleteOfAnUnknownConnectionIsNotFound(t *testing.T) {
	svc, _ := spyService(t)
	save(t, svc, newConn("keep", "pw"))

	for _, id := range []string{"no-such-id", "00000000-0000-0000-0000-000000000000"} {
		if err := svc.Delete(bg, id); !errors.Is(err, ErrConnectionNotFound) {
			t.Errorf("%q: err = %v, want ErrConnectionNotFound", id, err)
		}
	}
	if list, _ := svc.List(bg); len(list) != 1 {
		t.Errorf("list = %+v, want the saved connection untouched", list)
	}
}

func TestDeleteWithoutAKeychain(t *testing.T) {
	svc, _ := noKeychainService(t)
	saved, err := svc.Add(bg, newConn("c", ""), creds("pw"))
	if err != nil {
		t.Fatal(err)
	}

	if err := svc.Delete(bg, saved.Uuid.String()); err != nil {
		t.Fatal(err)
	}
	if list, _ := svc.List(bg); len(list) != 0 {
		t.Errorf("list = %+v", list)
	}
	if _, ok := svc.sessionGet(saved.Uuid.String()); ok {
		t.Error("session password stayed")
	}
}

// The connection is gone even if the keychain refuses to remove its entry: that
// is logged, not returned.
type failingDelete struct{ secrets.Store }

func (failingDelete) Delete(string) error { return errors.New("keychain locked") }

func TestDeleteSucceedsWhenTheKeychainCannotRemoveTheEntry(t *testing.T) {
	svc, spy := spyService(t)
	svc.secrets = failingDelete{spy}
	saved := save(t, svc, newConn("c", "pw"))

	if err := svc.Delete(bg, saved.Uuid.String()); err != nil {
		t.Fatalf("err = %v, want success", err)
	}
	if list, _ := svc.List(bg); len(list) != 0 {
		t.Errorf("list = %+v, want the connection gone", list)
	}
}

// Delete, Connect and SetActive share switchMu: running them at once must end.
func TestDeleteAndConnectAtOnceDoNotDeadlock(t *testing.T) {
	srv := tlsfake.StartWithPassword(t, "right")
	svc, _ := spyService(t)
	saved := fakeServerConn(t, svc, srv, true)
	id := saved.Uuid.String()

	done := make(chan struct{})
	go func() {
		defer close(done)
		res := make(chan error, 2)
		go func() { res <- svc.Connect(bg, id, creds("right")) }()
		go func() { res <- svc.Delete(bg, id) }()
		for range 2 {
			<-res // either order is allowed: Connect may find it gone
		}
	}()

	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("Delete and Connect deadlocked")
	}
	// Whatever the order, a deleted connection must not stay active.
	if got, err := svc.Active(bg); err == nil {
		t.Errorf("the deleted connection %v is active", got.Uuid)
	}
	if list, _ := svc.List(bg); len(list) != 0 {
		t.Errorf("list = %+v, want the connection gone", list)
	}
}
