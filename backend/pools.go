package backend

import (
	"context"
	"errors"
	"time"

	"pureSQL/internal/model"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// poolIdleTimeout is how long a pool that nobody uses stays open, unless it is
// the pool of the active connection's own database. A package variable so that
// tests can shorten it. A service reads it when it is created.
var poolIdleTimeout = 5 * time.Minute

const maxPoolConns = 4

// errClosed is returned for requests that arrive after Close.
var errClosed = errors.New("the connection service is closed")

// A PostgreSQL connection cannot change database, so there is one pool per
// connection and database.
type poolKey struct {
	id       uuid.UUID
	database string
}

// poolEntry is a pool with its users counted. The pool is closed only when it
// has been retired and nobody uses it any more, so a caller never loses its
// pool to a switch of the active connection, an eviction or a settings change.
// Its fields are guarded by ConnectionService.poolMu, except where noted.
type poolEntry struct {
	key poolKey
	// dsn identifies the settings the pool was opened with (it includes the
	// password), so that an edited connection gets a new pool.
	dsn string
	// primary is true for the connection's own database. Only the pool of the
	// active connection's own database is never evicted.
	primary bool

	ready chan struct{} // closed once pool or err is set
	pool  *pgxpool.Pool // set before ready is closed
	err   error         // set before ready is closed

	refs     int
	lastUsed time.Time
	retired  bool
	closed   bool
}

// acquire returns the pool of conn for database, opening it if needed. The
// caller must release the entry when done, and must not use the pool after.
// Concurrent calls for the same pool share one connection attempt.
func (c *ConnectionService) acquire(ctx context.Context, conn model.Connection, database string) (*poolEntry, error) {
	key := poolKey{id: conn.Uuid, database: database}
	dsn := conn.DSNFor(database)

	c.poolMu.Lock()
	if c.poolsClosed {
		c.poolMu.Unlock()
		return nil, errClosed
	}
	if c.pools == nil {
		c.pools = make(map[poolKey]*poolEntry)
	}

	e := c.pools[key]
	var stale *poolEntry
	if e != nil && e.dsn != dsn {
		stale = c.retireLocked(e)
		e = nil
	}
	if e != nil {
		e.refs++
		c.poolMu.Unlock()
		return c.wait(ctx, e)
	}

	e = &poolEntry{
		key:     key,
		dsn:     dsn,
		primary: database == conn.EffectiveDatabase(),
		ready:   make(chan struct{}),
		refs:    1,
	}
	c.pools[key] = e
	c.draining.Add(1)
	c.startJanitorLocked()
	c.poolMu.Unlock()

	c.finish(stale)

	// Opened with the application context, not the caller's, because other
	// callers may be waiting for this pool.
	pool, err := openPool(c.ctx, dsn)

	c.poolMu.Lock()
	e.pool, e.err = pool, err
	if err != nil {
		e.retired, e.closed = true, true
		e.refs--
		if c.pools[key] == e {
			delete(c.pools, key)
		}
	}
	close(e.ready)
	c.poolMu.Unlock()

	if err != nil {
		c.draining.Done()
		return nil, err
	}

	return e, nil
}

// wait blocks until the pool of an entry whose reference the caller holds is
// open, and gives the reference up if it cannot be used.
func (c *ConnectionService) wait(ctx context.Context, e *poolEntry) (*poolEntry, error) {
	select {
	case <-e.ready:
	case <-ctx.Done():
		c.release(e)
		return nil, ctx.Err()
	}
	if e.err != nil {
		c.release(e)
		return nil, e.err
	}

	return e, nil
}

// release gives a reference back. It closes the pool if the entry was retired
// meanwhile and this was the last reference.
func (c *ConnectionService) release(e *poolEntry) {
	c.poolMu.Lock()
	e.refs--
	e.lastUsed = time.Now()
	closeNow := c.shouldCloseLocked(e)
	c.poolMu.Unlock()

	if closeNow {
		c.finish(e)
	}
}

// shouldCloseLocked reports whether the entry must be closed now, and marks it
// closed so that only one caller does.
func (c *ConnectionService) shouldCloseLocked(e *poolEntry) bool {
	if e == nil || !e.retired || e.closed || e.refs > 0 || e.pool == nil {
		return false
	}
	e.closed = true
	return true
}

// retireLocked removes the entry from the set so that nobody gets it any more.
// It returns the entry if it can be closed right away.
func (c *ConnectionService) retireLocked(e *poolEntry) *poolEntry {
	e.retired = true
	if c.pools[e.key] == e {
		delete(c.pools, e.key)
	}
	if c.shouldCloseLocked(e) {
		return e
	}
	return nil
}

// finish closes the pool of an entry that shouldCloseLocked approved.
func (c *ConnectionService) finish(e *poolEntry) {
	if e == nil {
		return
	}
	e.pool.Close()
	c.draining.Done()
}

// retireConnection retires every pool of the connection with the given UUID.
// Pools in use close when their last user is done. It does not wait.
func (c *ConnectionService) retireConnection(id uuid.UUID) {
	c.poolMu.Lock()
	var closing []*poolEntry
	for key, e := range c.pools {
		if key.id == id {
			if e := c.retireLocked(e); e != nil {
				closing = append(closing, e)
			}
		}
	}
	c.poolMu.Unlock()

	if len(closing) > 0 {
		go func() {
			for _, e := range closing {
				c.finish(e)
			}
		}()
	}
}

// closePools retires every pool, stops the janitor and refuses new requests.
// It waits up to timeout for the pools in use to be released and closed.
func (c *ConnectionService) closePools(timeout time.Duration) {
	c.poolMu.Lock()
	c.poolsClosed = true
	if c.stopJanitor != nil {
		close(c.stopJanitor)
		c.stopJanitor = nil
	}
	var closing []*poolEntry
	for _, e := range c.pools {
		if e := c.retireLocked(e); e != nil {
			closing = append(closing, e)
		}
	}
	c.poolMu.Unlock()

	go func() {
		for _, e := range closing {
			c.finish(e)
		}
	}()

	done := make(chan struct{})
	go func() {
		c.draining.Wait() // nothing is added after poolsClosed is set
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(timeout):
	}
}

// startJanitorLocked starts the goroutine that evicts idle pools, once.
func (c *ConnectionService) startJanitorLocked() {
	if c.stopJanitor != nil {
		return
	}
	c.stopJanitor = make(chan struct{})
	idle := c.idleTimeout
	go c.janitor(c.stopJanitor, idle)
}

func (c *ConnectionService) janitor(stop <-chan struct{}, idle time.Duration) {
	tick := min(max(idle/4, 10*time.Millisecond), 30*time.Second)
	t := time.NewTicker(tick)
	defer t.Stop()

	for {
		select {
		case <-stop:
			return
		case <-t.C:
			c.evictIdle(idle)
		}
	}
}

// evictIdle closes the pools that were not used for idle, except the pool of
// the active connection's own database. A pool of a connection that is not
// active is evicted too, even for its own database.
func (c *ConnectionService) evictIdle(idle time.Duration) {
	activeID, hasActive := c.activeID()
	now := time.Now()

	c.poolMu.Lock()
	var closing []*poolEntry
	for _, e := range c.pools {
		if e.refs > 0 || e.pool == nil || now.Sub(e.lastUsed) < idle {
			continue
		}
		if e.primary && hasActive && e.key.id == activeID {
			continue
		}
		if e := c.retireLocked(e); e != nil {
			closing = append(closing, e)
		}
	}
	c.poolMu.Unlock()

	for _, e := range closing {
		c.finish(e)
	}
}

// poolCount returns the number of open pools. For tests.
func (c *ConnectionService) poolCount() int {
	c.poolMu.Lock()
	defer c.poolMu.Unlock()

	return len(c.pools)
}

// hasPool reports whether a pool is open for the connection and database. For
// tests.
func (c *ConnectionService) hasPool(id uuid.UUID, database string) bool {
	c.poolMu.Lock()
	defer c.poolMu.Unlock()

	_, ok := c.pools[poolKey{id: id, database: database}]
	return ok
}

// openPool returns a pool that has reached the server at least once. The pool
// discards dead connections and opens new ones as needed.
func openPool(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, err
	}
	config.ConnConfig.ConnectTimeout = connectTimeout
	config.MaxConns = maxPoolConns
	config.MaxConnIdleTime = 5 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(ctx, connectTimeout)
	defer cancel()

	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}

	return pool, nil
}
