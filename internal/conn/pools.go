package conn

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"
	"time"

	"pureSQL/internal/model"
	"pureSQL/internal/sshtunnel"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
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
// Its fields are guarded by Service.poolMu, except where noted.
type poolEntry struct {
	key poolKey
	// settings identifies what the pool was opened with (see poolSettings), so
	// that an edited connection gets a new pool.
	settings string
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
func (c *Service) acquire(ctx context.Context, conn model.Connection, database string) (*poolEntry, error) {
	key := poolKey{id: conn.Uuid, database: database}
	settings := poolSettings(conn, database)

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
	if e != nil && e.settings != settings {
		stale = c.retireLocked(e)
		e = nil
	}
	if e != nil {
		e.refs++
		c.poolMu.Unlock()
		return c.wait(ctx, e)
	}

	e = &poolEntry{
		key:      key,
		settings: settings,
		primary:  database == conn.EffectiveDatabase(),
		ready:    make(chan struct{}),
		refs:     1,
	}
	c.pools[key] = e
	c.draining.Add(1)
	c.startJanitorLocked()
	c.poolMu.Unlock()

	c.finish(stale)

	// Opened with the application context, not the caller's, because other
	// callers may be waiting for this pool.
	pool, err := openPool(c.appCtx, conn, database, c.tunnel(conn))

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
		c.forgetTunnel(conn)
		return nil, err
	}

	return e, nil
}

// wait blocks until the pool of an entry whose reference the caller holds is
// open, and gives the reference up if it cannot be used.
func (c *Service) wait(ctx context.Context, e *poolEntry) (*poolEntry, error) {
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
func (c *Service) release(e *poolEntry) {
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
func (c *Service) shouldCloseLocked(e *poolEntry) bool {
	if e == nil || !e.retired || e.closed || e.refs > 0 || e.pool == nil {
		return false
	}
	e.closed = true
	return true
}

// retireLocked removes the entry from the set so that nobody gets it any more.
// It returns the entry if it can be closed right away.
func (c *Service) retireLocked(e *poolEntry) *poolEntry {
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
func (c *Service) finish(e *poolEntry) {
	if e == nil {
		return
	}
	e.pool.Close()
	c.draining.Done()
}

// retireConnection retires every pool of the connection with the given UUID.
// Pools in use close when their last user is done. It does not wait.
func (c *Service) retireConnection(id uuid.UUID) {
	c.poolMu.Lock()
	var closing []*poolEntry
	for key, e := range c.pools {
		if key.id == id {
			if e := c.retireLocked(e); e != nil {
				closing = append(closing, e)
			}
		}
	}
	hooks := slices.Clone(c.retireHooks)
	c.poolMu.Unlock()

	for _, fn := range hooks {
		fn(id)
	}

	if len(closing) > 0 {
		go func() {
			for _, e := range closing {
				c.finish(e)
			}
		}()
	}
}

// OnRetire registers fn to be called with the UUID of a connection whenever its
// pools are retired: it was edited, deleted, or stopped being the active one.
// Whatever was read through those pools (a schema snapshot) is then out of date.
// fn must not call back into the service.
func (c *Service) OnRetire(fn func(uuid.UUID)) {
	c.poolMu.Lock()
	defer c.poolMu.Unlock()
	c.retireHooks = append(c.retireHooks, fn)
}

// closePools retires every pool, stops the janitor and refuses new requests.
// It waits up to timeout for the pools in use to be released and closed.
func (c *Service) closePools(timeout time.Duration) {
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
func (c *Service) startJanitorLocked() {
	if c.stopJanitor != nil {
		return
	}
	c.stopJanitor = make(chan struct{})
	idle := c.idleTimeout
	go c.janitor(c.stopJanitor, idle)
}

func (c *Service) janitor(stop <-chan struct{}, idle time.Duration) {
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
func (c *Service) evictIdle(idle time.Duration) {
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
func (c *Service) poolCount() int {
	c.poolMu.Lock()
	defer c.poolMu.Unlock()

	return len(c.pools)
}

// hasPool reports whether a pool is open for the connection and database. For
// tests.
func (c *Service) hasPool(id uuid.UUID, database string) bool {
	c.poolMu.Lock()
	defer c.poolMu.Unlock()

	_, ok := c.pools[poolKey{id: id, database: database}]
	return ok
}

// openPool returns a pool that has reached the server at least once. The pool
// discards dead connections and opens new ones as needed. They go through tunnel
// when it is not nil.
func openPool(ctx context.Context, conn model.Connection, database string, tunnel *sshtunnel.Dialer) (*pgxpool.Pool, error) {
	config, err := pgxConfig(conn, database)
	if err != nil {
		return nil, err
	}
	timeout := connectTimeoutOf(conn)
	config.ConnConfig.ConnectTimeout = timeout
	useTunnel(config.ConnConfig, tunnel)
	config.MaxConns = maxPoolConns
	config.MaxConnIdleTime = 5 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	if err := connectTunnel(ctx, tunnel); err != nil {
		pool.Close()
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}

	return pool, nil
}

// pgxConfig returns the pool settings for a database of the connection. The
// DSN carries everything but the TLS settings of the verify modes, which are
// built from the connection's root certificate (see model.TLSConfig) and
// replace the driver's own.
func pgxConfig(conn model.Connection, database string) (*pgxpool.Config, error) {
	tlsConfig, err := conn.TLSConfig()
	if err != nil {
		return nil, err
	}
	config, err := pgxpool.ParseConfig(conn.DSNFor(database))
	if err != nil {
		return nil, err
	}
	if tlsConfig != nil {
		config.ConnConfig.TLSConfig = tlsConfig
	}
	readOnly(conn, config.ConnConfig)

	return config, nil
}

// connConfig returns the settings of a single connection to a database of the
// connection, with the same TLS rules as pgxConfig. A session (see
// OpenSession) is opened with it.
func connConfig(conn model.Connection, database string) (*pgx.ConnConfig, error) {
	tlsConfig, err := conn.TLSConfig()
	if err != nil {
		return nil, err
	}
	config, err := pgx.ParseConfig(conn.DSNFor(database))
	if err != nil {
		return nil, err
	}
	if tlsConfig != nil {
		config.TLSConfig = tlsConfig
	}
	readOnly(conn, config)

	return config, nil
}

// readOnly makes the sessions of a read-only connection start read only.
func readOnly(conn model.Connection, config *pgx.ConnConfig) {
	if conn.ReadOnly {
		config.RuntimeParams["default_transaction_read_only"] = "on"
	}
}

// poolSettings identifies the settings a pool is opened with: the DSN (with the
// password), and what the DSN does not hold: the root certificate and the tunnel.
func poolSettings(conn model.Connection, database string) string {
	sum := sha256.Sum256([]byte(conn.SSLRootCert))
	return fmt.Sprintf("%s|%x|%t|%d|%t|%s", conn.DSNFor(database), sum, conn.ReadOnly, conn.StatementTimeout, conn.Production, tunnelSettings(conn))
}
