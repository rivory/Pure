package secrets

import (
	"errors"
	"testing"

	"github.com/zalando/go-keyring"
)

func testStore(t *testing.T, s Store) {
	t.Helper()

	if _, err := s.Get("a"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Get missing: err = %v, want ErrNotFound", err)
	}

	if err := s.Set("a", "p@ss:w/rd#?%"); err != nil {
		t.Fatal(err)
	}
	if got, err := s.Get("a"); err != nil || got != "p@ss:w/rd#?%" {
		t.Fatalf("Get = %q, %v", got, err)
	}

	if err := s.Set("a", "other"); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Get("a"); got != "other" {
		t.Fatalf("Get after overwrite = %q", got)
	}

	if err := s.Delete("a"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Get("a"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Get after Delete: err = %v, want ErrNotFound", err)
	}
	if err := s.Delete("a"); err != nil {
		t.Fatalf("Delete missing: %v", err)
	}
}

func TestMemory(t *testing.T) {
	s := NewMemory()
	if s.Persistent() {
		t.Error("memory store reports Persistent")
	}
	testStore(t, s)
}

func TestKeyring(t *testing.T) {
	keyring.MockInit()

	s := NewKeyring("pureSQL-test")
	if !s.Persistent() {
		t.Error("keyring store does not report Persistent")
	}
	testStore(t, s)
}

func TestKeyringServicesAreIsolated(t *testing.T) {
	keyring.MockInit()

	a, b := NewKeyring("svc-a"), NewKeyring("svc-b")
	if err := a.Set("id", "pw"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Get("id"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
}

func TestDetectUsesKeyring(t *testing.T) {
	keyring.MockInit()

	s := Detect("pureSQL-test")
	if !s.Persistent() {
		t.Fatal("Detect did not pick the keyring")
	}
	// The probe entry must not be left behind.
	if _, err := keyring.Get("pureSQL-test", probeKey); !errors.Is(err, keyring.ErrNotFound) {
		t.Fatalf("probe entry left behind: err = %v", err)
	}
}

func TestDetectFallsBackToMemory(t *testing.T) {
	keyring.MockInitWithError(errors.New("no secret service"))
	t.Cleanup(keyring.MockInit)

	s := Detect("pureSQL-test")
	if s.Persistent() {
		t.Fatal("Detect did not fall back to memory")
	}
	if err := s.Set("a", "b"); err != nil {
		t.Fatal(err)
	}
	if got, err := s.Get("a"); err != nil || got != "b" {
		t.Fatalf("Get = %q, %v", got, err)
	}
}
