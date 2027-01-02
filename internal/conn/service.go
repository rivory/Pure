// Package conn owns the saved connections: where they are stored, which one is
// active, and the PostgreSQL pools that serve them.
package conn

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"pureSQL/internal/model"
	"pureSQL/internal/secrets"
	"pureSQL/internal/sshtunnel"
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

	// session holds the secrets of this run, by connection UUID (and sshKey, for
	// the secret of its tunnel): the ones typed by the user and, once read, the
	// ones from the keychain (so that it is read once per run). It is never
	// written to disk.
	sessMu  sync.Mutex
	session map[string]string

	// One pool per connection and database, see pools.go.
	poolMu      sync.Mutex // guards the fields below and the poolEntry fields
	pools       map[poolKey]*poolEntry
	poolsClosed bool
	// retireHooks are called when a connection's pools are retired, see OnRetire.
	retireHooks []func(uuid.UUID)

	// The SSH tunnels, see tunnels.go.
	hostKeys      *sshtunnel.HostKeys // nil trusts no server
	tunnelMu      sync.Mutex          // guards the fields below
	tunnels       map[tunnelKey]*sshtunnel.Dialer
	tunnelsClosed bool

	// sessions are the dedicated connections of the SQL tabs, by connection
	// UUID (see OpenSession). They are outside the pools: a tab keeps its
	// transaction and its settings between runs.
	sessionsMu     sync.Mutex
	sessions       map[uuid.UUID]map[*Session]struct{}
	sessionsClosed bool
	stopJanitor    chan struct{} // closed to stop the janitor, nil until it runs
	idleTimeout    time.Duration // see poolIdleTimeout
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
	c := &Service{
		appCtx:      context.Background(),
		store:       st,
		secrets:     sec,
		idleTimeout: poolIdleTimeout,
	}
	c.testConn = func(ctx context.Context, conn model.Connection) error {
		return TestConnection(ctx, conn, c.hostKeys)
	}

	return c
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
// own that is closed at once. With a tunnel, that is one of its own too. keys
// are the known SSH servers.
func TestConnection(ctx context.Context, conn model.Connection, keys *sshtunnel.HostKeys) error {
	ctx, cancel := context.WithTimeout(ctx, connectTimeoutOf(conn))
	defer cancel()

	config, err := pgxConfig(conn, conn.EffectiveDatabase())
	if err != nil {
		return err
	}
	if conn.SSH.Enabled {
		tunnel := newTunnel(conn, keys)
		defer tunnel.Close()
		if err := connectTunnel(ctx, tunnel); err != nil {
			return err
		}
		useTunnel(config.ConnConfig, tunnel)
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

		SavePassword: sc.SavePassword,

		ReadOnly:         sc.ReadOnly,
		Production:       sc.Production,
		StatementTimeout: sc.StatementTimeout,

		SSH: model.SSH(sc.SSH),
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

		SavePassword: conn.SavePassword,

		ReadOnly:         conn.ReadOnly,
		Production:       conn.Production,
		StatementTimeout: conn.StatementTimeout,

		SSH: store.SSH(conn.SSH),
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

// hasKeychain reports whether passwords can be kept across runs.
func (c *Service) hasKeychain() bool {
	return c.secrets != nil && c.secrets.Persistent()
}

func (c *Service) sessionGet(id string) (string, bool) {
	c.sessMu.Lock()
	defer c.sessMu.Unlock()

	pw, ok := c.session[id]
	return pw, ok
}

func (c *Service) sessionSet(id, password string) {
	c.sessMu.Lock()
	defer c.sessMu.Unlock()

	if c.session == nil {
		c.session = make(map[string]string)
	}
	c.session[id] = password
}

func (c *Service) sessionDelete(id string) {
	c.sessMu.Lock()
	defer c.sessMu.Unlock()

	delete(c.session, id)
}

// password returns the password of a connection: the one of this session if
// there is one, else the keychain's when the connection saves its password.
// Otherwise it returns ErrPasswordRequired.
func (c *Service) password(id string, save bool) (string, error) {
	if pw, ok := c.sessionGet(id); ok {
		return pw, nil
	}
	if !save || !c.hasKeychain() {
		return "", ErrPasswordRequired
	}

	pw, err := c.secrets.Get(id)
	if errors.Is(err, secrets.ErrNotFound) {
		return "", ErrPasswordRequired
	}
	if err != nil {
		return "", fmt.Errorf("read password: %w", err)
	}
	c.sessionSet(id, pw)

	return pw, nil
}

// sshKey is where the secret of a connection's tunnel is kept, in the keychain
// and in the session.
func sshKey(id string) string { return id + "/ssh" }

// sshSecret returns the SSH password or passphrase of a connection, like
// password does, or "" when it is not known: only the tunnel can tell whether
// it needs one.
func (c *Service) sshSecret(id string, ssh model.SSH, save bool) (string, error) {
	if !ssh.UsesSecret() {
		return "", nil
	}
	secret, err := c.password(sshKey(id), save)
	if errors.Is(err, ErrPasswordRequired) {
		return "", nil
	}

	return secret, err
}

// Resolve returns the saved connection with the given UUID and its secrets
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
	conn.Password, err = c.password(id, sc.SavePassword)
	if err != nil {
		return model.Connection{}, err
	}
	conn.SSHSecret, err = c.sshSecret(id, conn.SSH, sc.SavePassword)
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
		conn.SavePassword = conn.SavePassword && c.hasKeychain()
		conns = append(conns, conn)
	}

	return conns, nil
}

// Add checks the settings and that the server accepts the connection, then
// saves it, and returns it as the frontend sees it (no password). The UUID is
// always generated here, whatever the frontend sends.
//
// The secrets are kept for this session. With SavePassword they also go to the
// keychain; on a computer without one, SavePassword is turned off, and the
// returned connection says so.
func (c *Service) Add(ctx context.Context, conn model.Connection, creds model.Credentials) (model.Connection, error) {
	if err := c.ready(); err != nil {
		return model.Connection{}, err
	}

	conn.Uuid = uuid.New()
	conn.Type = model.Postgres
	conn.SSH = conn.SSH.Normalized()
	conn.Password = creds.Password
	if conn.SSH.UsesSecret() {
		conn.SSHSecret = creds.SSHSecret
	}
	conn.SavePassword = conn.SavePassword && c.hasKeychain()
	if err := conn.Validate(); err != nil {
		return model.Connection{}, err
	}
	if err := c.testConn(ctx, conn); err != nil {
		return model.Connection{}, err
	}

	id := conn.Uuid.String()
	if conn.SavePassword {
		if err := c.saveSecrets(id, conn); err != nil {
			_ = c.deleteSecrets(id)
			return model.Connection{}, err
		}
	}
	if err := c.store.SaveConnection(ctx, toStore(conn)); err != nil {
		if conn.SavePassword {
			_ = c.deleteSecrets(id) // do not leave an orphaned secret
		}
		return model.Connection{}, err
	}
	c.keepSecrets(id, conn)

	sc, position, err := c.find(ctx, id)
	if err != nil {
		return model.Connection{}, err
	}

	return toModel(sc, position)
}

// saveSecrets writes the secrets of a connection to the keychain.
func (c *Service) saveSecrets(id string, conn model.Connection) error {
	if err := c.secrets.Set(id, conn.Password); err != nil {
		return fmt.Errorf("store password: %w", err)
	}
	if conn.SSHSecret == "" {
		return nil
	}
	if err := c.secrets.Set(sshKey(id), conn.SSHSecret); err != nil {
		return fmt.Errorf("store the SSH password: %w", err)
	}

	return nil
}

// deleteSecrets removes the secrets of a connection from the keychain.
func (c *Service) deleteSecrets(id string) error {
	return errors.Join(c.secrets.Delete(id), c.secrets.Delete(sshKey(id)))
}

// keepSecrets keeps the secrets of a connection that works for this session.
func (c *Service) keepSecrets(id string, conn model.Connection) {
	c.sessionSet(id, conn.Password)
	if conn.SSHSecret == "" {
		c.sessionDelete(sshKey(id))
		return
	}
	c.sessionSet(sshKey(id), conn.SSHSecret)
}

// Update checks the new settings and that the server accepts them, then saves
// them. An empty password keeps the current one, unless it would go elsewhere or
// less protected, which is an error (see passwordFor). An empty SSH secret keeps
// the current one, unless the SSH server, the user or the way to sign in
// changed: the secret of one server is never sent to another. Turning SavePassword on writes
// the secrets to the keychain; turning it off removes them from there. They are
// always kept for this session.
func (c *Service) Update(ctx context.Context, conn model.Connection, creds model.Credentials) error {
	if err := c.ready(); err != nil {
		return err
	}

	id := conn.Uuid.String()
	existing, _, err := c.find(ctx, id)
	if err != nil {
		return err
	}
	conn.Type = model.ConnectionType(existing.Type)
	conn.SavePassword = conn.SavePassword && c.hasKeychain()

	// Without a known password (not saved, and not typed in this session) an
	// empty one is tried as is: a server that wants one rejects it and the user
	// is asked to enter it.
	password := creds.Password
	typed := password != ""
	unknown := false
	if !typed {
		pw, err := c.passwordFor(existing, conn)
		switch {
		case errors.Is(err, ErrPasswordRequired):
			unknown = true
		case err != nil:
			return err
		}
		password = pw
	}

	conn.Password = password

	conn.SSH = conn.SSH.Normalized()
	sameSSH := conn.SSH == model.SSH(existing.SSH)
	conn.SSHSecret = ""
	sshTyped := creds.SSHSecret != "" && conn.SSH.UsesSecret()
	if sshTyped {
		conn.SSHSecret = creds.SSHSecret
	} else if sameSSH {
		conn.SSHSecret, err = c.sshSecret(id, conn.SSH, existing.SavePassword)
		if err != nil {
			return err
		}
	}

	if err := conn.Validate(); err != nil {
		return err
	}
	if err := c.testConn(ctx, conn); err != nil {
		return err
	}

	// The keychain is written before the row, so that a failure changes nothing.
	// An unknown password is not written: there is nothing to save, and an empty
	// one would be tried instead of asking the user.
	if conn.SavePassword && !unknown && (typed || !existing.SavePassword) {
		if err := c.secrets.Set(id, password); err != nil {
			return fmt.Errorf("store password: %w", err)
		}
	}
	switch {
	case conn.SavePassword && conn.SSHSecret != "" && (sshTyped || !existing.SavePassword):
		if err := c.secrets.Set(sshKey(id), conn.SSHSecret); err != nil {
			return fmt.Errorf("store the SSH password: %w", err)
		}
	case !sameSSH && existing.SavePassword && c.hasKeychain():
		// Before the row too: the old secret must not outlive the old server.
		if err := c.secrets.Delete(sshKey(id)); err != nil {
			return fmt.Errorf("remove the saved SSH password: %w", err)
		}
	}
	if err := c.store.SaveConnection(ctx, toStore(conn)); err != nil {
		return err
	}
	c.keepSecrets(id, conn)

	// The pools were opened with the old settings.
	c.refreshActive(conn)
	c.retireConnection(conn.Uuid)
	// A session is closed only when its own settings changed: a rename keeps the
	// tabs of the connection.
	c.closeSessionsWhere(conn.Uuid, func(s *Session) bool {
		return s.settings != poolSettings(conn, s.database)
	})
	c.retireTunnels(conn.Uuid, tunnelSettings(conn))

	if !conn.SavePassword && existing.SavePassword {
		if err := c.deleteSecrets(id); err != nil {
			return fmt.Errorf("remove the saved password: %w", err)
		}
	}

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
// save. It returns ErrPasswordRequired when the password is not known, see Connect. The pools of
// the previous connection are closed once nothing uses them.
func (c *Service) SetActive(ctx context.Context, conn model.Connection) error {
	id := conn.Uuid.String()
	if err := c.ready(); err != nil {
		return err
	}

	// The lock comes first, as in Connect: a Delete in between must not leave a
	// deleted connection active.
	c.switchMu.Lock()
	defer c.switchMu.Unlock()

	// Resolve returns ErrPasswordRequired before anything tries to connect.
	conn, err := c.Resolve(ctx, id)
	if err != nil {
		return err
	}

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

// Connect makes a saved connection the active one with the secrets the user
// typed, for a connection whose password is not known (ErrPasswordRequired), or
// whose SSH secret is not, or that have changed. An empty one is the one already
// known, if any. Like SetActive it uses the saved settings, and the previous
// connection stays active if the server refuses. Only secrets that worked are
// kept: for this session, and in the keychain if the connection saves its
// password (this also restores an entry that went missing). Without a known
// password, an empty one is tried as is. A wrong one is an authentication error, never
// ErrPasswordRequired.
func (c *Service) Connect(ctx context.Context, id string, creds model.Credentials) error {
	if err := c.ready(); err != nil {
		return err
	}

	// The lock comes first: a Delete that ran between the lookup and the switch
	// would leave a deleted connection active.
	c.switchMu.Lock()
	defer c.switchMu.Unlock()

	sc, position, err := c.find(ctx, id)
	if err != nil {
		return err
	}
	conn, err := toModel(sc, position)
	if err != nil {
		return err
	}
	conn.Password, conn.SSHSecret = creds.Password, creds.SSHSecret
	if conn.Password == "" {
		conn.Password, err = c.password(id, sc.SavePassword)
		if err != nil && !errors.Is(err, ErrPasswordRequired) {
			return err
		}
	}
	if conn.SSHSecret == "" || !conn.SSH.UsesSecret() {
		conn.SSHSecret, err = c.sshSecret(id, conn.SSH, sc.SavePassword)
		if err != nil {
			return err
		}
	}

	e, err := c.acquire(ctx, conn, conn.EffectiveDatabase())
	if err != nil {
		return err
	}
	c.keepSecrets(id, conn)
	if sc.SavePassword && c.hasKeychain() {
		if err := c.saveSecrets(id, conn); err != nil {
			// The connection works, so this is not worth failing for.
			slog.Warn("could not save the password", "uuid", id, "err", err)
		}
	}
	previous := c.swapActive(&activeConnection{conn: conn})
	c.release(e) // after the swap, so the new pool is never idle and inactive

	if previous != nil && previous.conn.Uuid != conn.Uuid {
		c.retireConnection(previous.conn.Uuid)
	}

	return nil
}

// KeychainAvailable reports whether this computer keeps passwords across runs.
// It does not probe the keychain again: the answer is known from startup.
func (c *Service) KeychainAvailable() bool {
	return c.ready() == nil && c.hasKeychain()
}

// Delete removes a saved connection: its row, its pools and tunnel, its
// secrets (the session copies and the keychain entries), and its place as the active connection.
// It is ErrConnectionNotFound for an unknown id. It runs in order with SetActive
// and Connect. The row goes first, as it is the source of truth: if the keychain
// entry cannot be removed after that, the connection is gone all the same, so
// that is logged and not returned.
func (c *Service) Delete(ctx context.Context, id string) error {
	if err := c.ready(); err != nil {
		return err
	}

	c.switchMu.Lock()
	defer c.switchMu.Unlock()

	// The store does not mind a missing id, so this is where NOT_FOUND comes from.
	if _, _, err := c.find(ctx, id); err != nil {
		return err
	}
	if err := c.store.DeleteConnection(ctx, id); err != nil {
		return err
	}
	if active, ok := c.activeID(); ok && active.String() == id {
		c.swapActive(nil)
	}
	if err := c.forget(id); err != nil {
		slog.Warn("could not remove the saved password of a deleted connection", "uuid", id, "err", err)
	}

	return nil
}

// forget removes everything kept of a connection's secrets: the keychain
// entries, the session copies, and the pools and tunnels opened with them. For deleting a
// connection (see Delete).
func (c *Service) forget(id string) error {
	c.sessionDelete(id)
	c.sessionDelete(sshKey(id))
	if parsed, err := uuid.Parse(id); err == nil {
		c.retireConnection(parsed)
		c.closeSessionsWhere(parsed, func(*Session) bool { return true })
		c.retireTunnels(parsed, "")
	}
	if !c.hasKeychain() {
		return nil
	}

	return c.deleteSecrets(id)
}

// Close closes every pool, waiting briefly for pending requests, then every
// tunnel, and forgets the secrets of this session.
func (c *Service) Close() {
	c.switchMu.Lock()
	defer c.switchMu.Unlock()

	c.sessMu.Lock()
	c.session = nil
	c.sessMu.Unlock()

	c.swapActive(nil)
	c.closeAllSessions()
	c.closePools(closeTimeout)
	c.closeTunnels()
}

// swapActive installs next and returns the connection it replaced.
func (c *Service) swapActive(next *activeConnection) *activeConnection {
	c.mu.Lock()
	defer c.mu.Unlock()

	previous := c.active
	c.active = next

	return previous
}
