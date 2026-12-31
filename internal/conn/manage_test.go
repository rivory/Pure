package conn

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"pureSQL/internal/model"
	"pureSQL/internal/secrets"
)

func TestDuplicateCopiesTheRowAndItsPassword(t *testing.T) {
	svc, sec, tested := offlineService(t, t.TempDir())
	in := newConn("local", "")
	in.Database, in.ReadOnly, in.Production, in.StatementTimeout = "shop", true, true, 30
	source, err := svc.Add(bg, in, creds("needle-pw"))
	if err != nil {
		t.Fatal(err)
	}
	before := len(*tested)

	copied, err := svc.Duplicate(bg, source.Uuid.String())
	if err != nil {
		t.Fatal(err)
	}

	if copied.Uuid == source.Uuid {
		t.Error("the copy has the UUID of the original")
	}
	want := source
	want.ID, want.Uuid, want.Name = 2, copied.Uuid, "local copy"
	if copied != want {
		t.Errorf("copy = %+v, want %+v", copied, want)
	}
	if got, _ := sec.Get(copied.Uuid.String()); got != "needle-pw" {
		t.Errorf("keychain = %q, want the password", got)
	}
	if data, _ := json.Marshal(copied); strings.Contains(string(data), "needle-pw") {
		t.Errorf("the password goes to the frontend: %s", data)
	}
	if len(*tested) != before {
		t.Error("the copy was tested: duplicating does not connect")
	}
}

func TestDuplicateNumbersTheCopies(t *testing.T) {
	svc, _, _ := offlineService(t, t.TempDir())
	source, _ := svc.Add(bg, newConn("local", ""), creds("pw"))

	id := source.Uuid.String()
	for _, want := range []string{"local copy", "local copy 2", "local copy 3"} {
		copied, err := svc.Duplicate(bg, id)
		if err != nil || copied.Name != want {
			t.Errorf("name = %q, %v, want %q", copied.Name, err, want)
		}
		id = copied.Uuid.String() // a copy of the copy
	}
}

func TestDuplicateOfAnUnsavedPassword(t *testing.T) {
	svc, spy := spyService(t)
	in := newConn("c", "")
	in.SavePassword = false
	source, _ := svc.Add(bg, in, creds("typed"))

	copied, err := svc.Duplicate(bg, source.Uuid.String())
	if err != nil {
		t.Fatal(err)
	}
	if spy.sets != 0 {
		t.Error("a password that is not saved went to the keychain")
	}
	if got, err := svc.Resolve(bg, copied.Uuid.String()); err != nil || got.Password != "typed" {
		t.Errorf("Resolve = %v: the copy should use the password of this session", err)
	}

	// Not known any more: the copy is made, and asks for it.
	svc.sessionDelete(source.Uuid.String())
	copied, err = svc.Duplicate(bg, source.Uuid.String())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Resolve(bg, copied.Uuid.String()); !errors.Is(err, ErrPasswordRequired) {
		t.Errorf("Resolve = %v, want ErrPasswordRequired", err)
	}
}

func TestDuplicateFailures(t *testing.T) {
	svc, spy := spyService(t)
	if _, err := svc.Duplicate(bg, "nope"); !errors.Is(err, ErrConnectionNotFound) {
		t.Errorf("err = %v, want ErrConnectionNotFound", err)
	}

	source, _ := svc.Add(bg, newConn("c", ""), creds("pw"))
	spy.setErr = errors.New("keychain locked")
	if _, err := svc.Duplicate(bg, source.Uuid.String()); err == nil {
		t.Error("a keychain failure was not reported")
	}
	if got, _ := svc.List(bg); len(got) != 1 {
		t.Errorf("%d connections, want no copy left behind", len(got))
	}
}

func TestTestSaved(t *testing.T) {
	svc, sec, tested := offlineService(t, t.TempDir())
	source, _ := svc.Add(bg, newConn("c", ""), creds("pw"))
	id := source.Uuid.String()

	if err := svc.TestSaved(bg, id); err != nil {
		t.Fatal(err)
	}
	if last := (*tested)[len(*tested)-1]; last.Password != "pw" || last.Host != source.Host {
		t.Errorf("tested %v, want the saved settings and password", last.Host)
	}
	if _, active := svc.activeID(); active {
		t.Error("the test made the connection active")
	}

	refused := errors.New("refused")
	svc.testConn = func(context.Context, model.Connection) error { return refused }
	if err := svc.TestSaved(bg, id); !errors.Is(err, refused) {
		t.Errorf("err = %v, want the server's", err)
	}

	svc.sessionDelete(id)
	if err := sec.Delete(id); err != nil && !errors.Is(err, secrets.ErrNotFound) {
		t.Fatal(err)
	}
	if err := svc.TestSaved(bg, id); !errors.Is(err, ErrPasswordRequired) {
		t.Errorf("err = %v, want ErrPasswordRequired", err)
	}
	if err := svc.TestSaved(bg, "nope"); !errors.Is(err, ErrConnectionNotFound) {
		t.Errorf("err = %v, want ErrConnectionNotFound", err)
	}
}
