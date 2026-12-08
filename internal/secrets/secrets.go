// Package secrets stores connection passwords outside the database, in the
// operating system keychain when one is available.
package secrets

import (
	"errors"
	"sync"

	"github.com/zalando/go-keyring"
)

// ErrNotFound is returned by Get when no secret is stored for the id.
var ErrNotFound = errors.New("secret not found")

// probeKey is the entry Detect writes and removes to test the keyring.
const probeKey = "pureSQL-keyring-probe"

// Store keeps one secret per connection id. Implementations are safe for
// concurrent use.
type Store interface {
	// Get returns the secret for id, or ErrNotFound.
	Get(id string) (string, error)
	// Set stores the secret for id, replacing any previous one.
	Set(id, password string) error
	// Delete removes the secret for id. Deleting a missing secret is not an
	// error.
	Delete(id string) error
	// Persistent reports whether secrets survive the process.
	Persistent() bool
}

type keyringStore struct{ service string }

// NewKeyring returns a Store backed by the operating system keychain.
func NewKeyring(service string) Store {
	return keyringStore{service: service}
}

func (k keyringStore) Get(id string) (string, error) {
	v, err := keyring.Get(k.service, id)
	if errors.Is(err, keyring.ErrNotFound) {
		return "", ErrNotFound
	}
	return v, err
}

func (k keyringStore) Set(id, password string) error {
	return keyring.Set(k.service, id, password)
}

func (k keyringStore) Delete(id string) error {
	err := keyring.Delete(k.service, id)
	if errors.Is(err, keyring.ErrNotFound) {
		return nil
	}
	return err
}

func (keyringStore) Persistent() bool { return true }

type memoryStore struct {
	mu sync.Mutex
	m  map[string]string
}

// NewMemory returns a Store that keeps secrets in memory only.
func NewMemory() Store {
	return &memoryStore{m: make(map[string]string)}
}

func (s *memoryStore) Get(id string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	v, ok := s.m[id]
	if !ok {
		return "", ErrNotFound
	}
	return v, nil
}

func (s *memoryStore) Set(id, password string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.m[id] = password
	return nil
}

func (s *memoryStore) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	delete(s.m, id)
	return nil
}

func (*memoryStore) Persistent() bool { return false }

// Detect returns a keyring Store if the keyring works, and a memory Store
// otherwise (for example on Linux without a secret service). It probes the
// keyring by writing and deleting a throwaway entry.
func Detect(service string) Store {
	if err := keyring.Set(service, probeKey, "probe"); err != nil {
		return NewMemory()
	}
	if err := keyring.Delete(service, probeKey); err != nil {
		return NewMemory()
	}
	return NewKeyring(service)
}
