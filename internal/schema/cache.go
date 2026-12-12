package schema

import (
	"context"
	"sync"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// snapshotKey names a snapshot: one per connection and database.
type snapshotKey struct {
	id       uuid.UUID
	database string
}

// cached is one snapshot slot. Its lock makes concurrent readers of a missing
// snapshot wait for one read instead of starting many.
type cached struct {
	mu   sync.Mutex
	snap *Snapshot
}

// slot returns the slot of a key, making it when it is new.
func (s *Service) slot(k snapshotKey) *cached {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	if s.cache == nil {
		s.cache = map[snapshotKey]*cached{}
	}
	c := s.cache[k]
	if c == nil {
		c = &cached{}
		s.cache[k] = c
	}

	return c
}

// forget drops every snapshot of a connection. It is called when the
// connection's pools are retired: the settings may point elsewhere now.
func (s *Service) forget(id uuid.UUID) {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	for k := range s.cache {
		if k.id == id {
			delete(s.cache, k)
		}
	}
}

// Snapshot returns the structure of a database of a saved connection (its own
// database when database is empty). A snapshot read before is returned as it
// is, unless refresh is set; refresh reads it again.
func (s *Service) Snapshot(ctx context.Context, connUUID, database string, refresh bool) (*Snapshot, error) {
	c, err := s.conns.Resolve(ctx, connUUID)
	if err != nil {
		return nil, err
	}
	if database == "" {
		database = c.EffectiveDatabase()
	}

	slot := s.slot(snapshotKey{c.Uuid, database})
	slot.mu.Lock()
	defer slot.mu.Unlock()
	if slot.snap != nil && !refresh {
		return slot.snap, nil
	}

	var snap *Snapshot
	err = s.conns.WithPool(ctx, c, database, func(pool *pgxpool.Pool) (err error) {
		snap, err = read(ctx, pool, database)
		return err
	})
	if err != nil {
		return nil, err
	}
	slot.snap = snap

	return snap, nil
}
