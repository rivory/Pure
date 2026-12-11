// Package conn owns the saved connections: where they are stored, which one is
// active, and the PostgreSQL pools that serve them.
package conn

import (
	"context"
	"errors"
	"fmt"
	"pureSQL/internal/model"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	connectTimeout = 10 * time.Second
	closeTimeout   = 2 * time.Second
)

// Errors the frontend can recognise by message. They are defined in model so
// that apperr can map them without importing this package.
var (
	ErrPasswordRequired   = model.ErrPasswordRequired
	ErrConnectionNotFound = model.ErrConnectionNotFound
	ErrUnavailable        = model.ErrUnavailable
)

// Service keeps the connections, the active one and the pools. Its methods are
// safe for concurrent use. It is not bound to the frontend: the app package
// wraps it.
type Service struct {
	// appCtx is the application context, set by Start before the service is
	// used. Pools are opened with it, see acquire.
	appCtx  context.Context
	store   *store.Store
	secrets secrets.Store
	// startErr is set when the service could not be created, see Unavailable.
	startErr error
	// testConn checks that a server accepts the connection. A field so tests
	// do not need a PostgreSQL server.
	testConn func(context.Context, model.Connection) error

	// Wails calls bound methods concurrently.
	mu     sync.RWMutex // guards active
	active *activeConnection
	// switchMu makes concurrent switches apply in order.
	switchMu sync.Mutex

	// One pool per connection and database, see pools.go.
	poolMu      sync.Mutex // guards the fields below and the poolEntry fields
	pools       map[poolKey]*poolEntry
	poolsClosed bool
	stopJanitor chan struct{} // closed to stop the janitor, nil until it runs
	idleTimeout time.Duration // see poolIdleTimeout
	// draining counts the pools opened and not yet closed.
	draining sync.WaitGroup
}

// activeConnection is the connection the sidebar works with. It holds the
// settings it was activated with, password included. Its pools are in
// Service.pools.
type activeConnection struct {
	conn model.Connection
}

// New returns a service that keeps connection details in st and passwords in
// sec. The caller owns both and closes them after Close.
func New(st *store.Store, sec secrets.Store) *Service {
	return &Service{
		appCtx:      context.Background(),
		store:       st,
		secrets:     sec,
		testConn:    TestConnection,
		idleTimeout: poolIdleTimeout,
	}
}

// Unavailable returns a service whose storage backed methods all fail with
// ErrUnavailable wrapping cause. It lets the application start, and tell the
// user what is wrong, when the local storage cannot be opened.
func Unavailable(cause error) *Service {
	return &Service{appCtx: context.Background(), startErr: cause, idleTimeout: poolIdleTimeout}
}

// Start gives the service the application context, which the pools are opened
// with. Call it once, before the service is used.
func (c *Service) Start(ctx context.Context) {
	c.appCtx = ctx
}

func (c *Service) ready() error {
	if c.startErr != nil {
		return fmt.Errorf("%w: %w", ErrUnavailable, c.startErr)
	}
	return nil
}

// TestConnection checks that the server accepts conn, with a connection of its
// own that is closed at once.
func TestConnection(ctx context.Context, conn model.Connection) error {
	ctx, cancel := context.WithTimeout(ctx, connectTimeout)
	defer cancel()

	config, err := pgxConfig(conn, conn.EffectiveDatabase())
	if err != nil {
		return err
	}
	c, err := pgx.ConnectConfig(ctx, config.ConnConfig)
	if err != nil {
		return err
	}
	c.Close(ctx)

	return nil
}

// toModel converts a stored connection. It never has a password.
func toModel(sc store.Connection, position int) (model.Connection, error) {
	id, err := uuid.Parse(sc.ID)
	if err != nil {
		return model.Connection{}, fmt.Errorf("stored connection %q has an invalid id: %w", sc.ID, err)
	}

	return model.Connection{
		ID:       position,
		Uuid:     id,
		Name:     sc.Name,
		Type:     model.ConnectionType(sc.Type),
		Host:     sc.Host,
		Port:     sc.Port,
		Username: sc.Username,
		Database: sc.Database,
		SSLMode:  sc.SSLMode,

		SSLRootCert: sc.SSLRootCert,
	}, nil
}

func toStore(conn model.Connection) store.Connection {
	return store.Connection{
		ID:       conn.Uuid.String(),
		Name:     conn.Name,
		Type:     string(conn.Type),
		Host:     conn.Host,
		Port:     conn.Port,
		Username: conn.Username,
		Database: conn.Database,
		SSLMode:  conn.SSLMode,

		SSLRootCert: conn.SSLRootCert,
	}
}

// find returns the stored connection with the given UUID and its 1-based
// position in the list.
func (c *Service) find(ctx context.Context, id string) (store.Connection, int, error) {
	stored, err := c.store.ListConnections(ctx)
	if err != nil {
		return store.Connection{}, 0, err
	}
	for i, sc := range stored {
		if sc.ID == id {
			return sc, i + 1, nil
		}
	}

	return store.Connection{}, 0, fmt.Errorf("%w: %s", ErrConnectionNotFound, id)
}

// password returns the stored password, or ErrPasswordRequired.
func (c *Service) password(id string) (string, error) {
	pw, err := c.secrets.Get(id)
	if errors.Is(err, secrets.ErrNotFound) {
		return "", ErrPasswordRequired
	}
	if err != nil {
		return "", fmt.Errorf("read password: %w", err)
	}

	return pw, nil
}

// Resolve returns the saved connection with the given UUID and its password
// filled in, ready for GetDSN. The result must not be sent to the frontend.
func (c *Service) Resolve(ctx context.Context, id string) (model.Connection, error) {
	if err := c.ready(); err != nil {
		return model.Connection{}, err
	}

	sc, position, err := c.find(ctx, id)
	if err != nil {
		return model.Connection{}, err
	}
	conn, err := toModel(sc, position)
	if err != nil {
		return model.Connection{}, err
	}
	conn.Password, err = c.password(id)
	if err != nil {
		return model.Connection{}, err
	}

	return conn, nil
}

// List returns the saved connections in the order they were added. It never
// includes passwords.
func (c *Service) List(ctx context.Context) ([]model.Connection, error) {
	if err := c.ready(); err != nil {
		return nil, err
	}

	stored, err := c.store.ListConnections(ctx)
	if err != nil {
		return nil, err
	}

	conns := make([]model.Connection, 0, len(stored))
	for i, sc := range stored {
		conn, err := toModel(sc, i+1)
		if err != nil {
			return nil, err
		}
		conns = append(conns, conn)
	}

	return conns, nil
}

// Add checks the settings and that the server accepts the connection, then
// saves it. The password goes to the secrets store only. The UUID is always
// generated here, whatever the frontend sends.
func (c *Service) Add(ctx context.Context, conn model.Connection, password string) error {
	if err := c.ready(); err != nil {
		return err
	}

	conn.Uuid = uuid.New()
	conn.Type = model.Postgres
	conn.Password = password
	if err := conn.Validate(); err != nil {
		return err
	}
	if err := c.testConn(ctx, conn); err != nil {
		return err
	}

	id := conn.Uuid.String()
	if err := c.secrets.Set(id, password); err != nil {
		return fmt.Errorf("store password: %w", err)
	}
	if err := c.store.SaveConnection(ctx, toStore(conn)); err != nil {
		_ = c.secrets.Delete(id) // do not leave an orphaned secret
		return err
	}

	return nil
}

// Update checks the new settings and that the server accepts them, then saves
// them. An empty password keeps the stored one.
func (c *Service) Update(ctx context.Context, conn model.Connection, password string) error {
	if err := c.ready(); err != nil {
		return err
	}

	id := conn.Uuid.String()
	existing, _, err := c.find(ctx, id)
	if err != nil {
		return err
	}
	conn.Type = model.ConnectionType(existing.Type)

	// Without a stored secret (no keyring), an empty password is tried as is:
	// a server that wants one rejects it and the user is asked to enter it.
	missing := false
	if password == "" {
		pw, err := c.secrets.Get(id)
		switch {
		case errors.Is(err, secrets.ErrNotFound):
			missing = true
		case err != nil:
			return fmt.Errorf("read password: %w", err)
		}
		password = pw
	} else {
		missing = true // write the new one below
	}

	conn.Password = password
	if err := conn.Validate(); err != nil {
		return err
	}
	if err := c.testConn(ctx, conn); err != nil {
		return err
	}

	if err := c.store.SaveConnection(ctx, toStore(conn)); err != nil {
		return err
	}
	if missing {
		if err := c.secrets.Set(id, password); err != nil {
			return fmt.Errorf("store password: %w", err)
		}
	}

	// The pools were opened with the old settings.
	c.refreshActive(conn)
	c.retireConnection(conn.Uuid)

	return nil
}

// refreshActive makes the settings of conn current if it is the active
// connection, so that requests after an edit do not use the old ones.
func (c *Service) refreshActive(conn model.Connection) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.active != nil && c.active.conn.Uuid == conn.Uuid {
		c.active = &activeConnection{conn: conn}
	}
}

// Active returns the settings of the active connection, password included. The
// result must not be sent to the frontend.
func (c *Service) Active(ctx context.Context) (model.Connection, error) {
	if err := c.ready(); err != nil {
		return model.Connection{}, err
	}

	c.mu.RLock()
	defer c.mu.RUnlock()

	if c.active == nil {
		return model.Connection{}, errors.New("no active connection")
	}

	return c.active.conn, nil
}

// activeID returns the UUID of the active connection.
func (c *Service) activeID() (uuid.UUID, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()

	if c.active == nil {
		return uuid.UUID{}, false
	}

	return c.active.conn.Uuid, true
}

// WithPool runs fn with the pool of conn for database. The pool stays open
// until fn returns, even if the active connection changes meanwhile.
func (c *Service) WithPool(ctx context.Context, conn model.Connection, database string, fn func(*pgxpool.Pool) error) error {
	if err := c.ready(); err != nil {
		return err
	}

	e, err := c.acquire(ctx, conn, database)
	if err != nil {
		return err
	}
	defer c.release(e)

	return fn(e.pool)
}

// SetActive makes a saved connection the active one. If its server
// cannot be reached, the previous connection stays active. Only the UUID of
// conn is used: the saved settings and the password come from the local
// storage, so a stored password cannot be sent to a server the user did not
// save. It returns ErrPasswordRequired when no password is stored. The pools of
// the previous connection are closed once nothing uses them.
func (c *Service) SetActive(ctx context.Context, conn model.Connection) error {
	id := conn.Uuid.String()
	if err := c.ready(); err != nil {
		return err
	}
	if _, err := c.password(id); err != nil {
		return err // before looking further, so nothing tries to connect
	}
	conn, err := c.Resolve(ctx, id)
	if err != nil {
		return err
	}

	c.switchMu.Lock()
	defer c.switchMu.Unlock()

	e, err := c.acquire(ctx, conn, conn.EffectiveDatabase())
	if err != nil {
		return err
	}
	previous := c.swapActive(&activeConnection{conn: conn})
	c.release(e) // after the swap, so the new pool is never idle and inactive

	if previous != nil && previous.conn.Uuid != conn.Uuid {
		c.retireConnection(previous.conn.Uuid) // does not wait for pending requests
	}

	return nil
}

// Close closes every pool, waiting briefly for pending requests.
func (c *Service) Close() {
	c.switchMu.Lock()
	defer c.switchMu.Unlock()

	c.swapActive(nil)
	c.closePools(closeTimeout)
}

// swapActive installs next and returns the connection it replaced.
func (c *Service) swapActive(next *activeConnection) *activeConnection {
	c.mu.Lock()
	defer c.mu.Unlock()

	previous := c.active
	c.active = next

	return previous
}
