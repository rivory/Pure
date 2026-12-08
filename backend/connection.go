package backend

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
	queryTimeout   = 30 * time.Second
	closeTimeout   = 2 * time.Second
)

// Errors the frontend can recognise by message.
var (
	// ErrPasswordRequired is returned when a connection has no stored password,
	// for example after a restart on a system without a keyring.
	ErrPasswordRequired = errors.New("password required: edit the connection and enter it again")
	// ErrConnectionNotFound is returned for an unknown connection UUID.
	ErrConnectionNotFound = errors.New("connection not found")
	// ErrUnavailable is returned by every storage backed method when the
	// application could not open its local storage at startup.
	ErrUnavailable = errors.New("pureSQL could not open its local storage")
)

type ConnectionService struct {
	ctx     context.Context
	store   *store.Store
	secrets secrets.Store
	// startErr is set when the service could not be created, see NewUnavailable.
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
// ConnectionService.pools.
type activeConnection struct {
	conn model.Connection
}

// NewConnectionService returns a service that keeps connection details in st
// and passwords in sec. The caller owns both and closes them after Close.
func NewConnectionService(st *store.Store, sec secrets.Store) *ConnectionService {
	return &ConnectionService{
		ctx:         context.Background(),
		store:       st,
		secrets:     sec,
		testConn:    TestConnection,
		idleTimeout: poolIdleTimeout,
	}
}

// NewUnavailable returns a service whose storage backed methods all fail with
// ErrUnavailable wrapping cause. It lets the application start, and tell the
// user what is wrong, when the local storage cannot be opened.
func NewUnavailable(cause error) *ConnectionService {
	return &ConnectionService{ctx: context.Background(), startErr: cause, idleTimeout: poolIdleTimeout}
}

// Start gives the service the application context, which cancels its requests
// on shutdown. It is a function rather than a method so that Wails does not
// expose it to the frontend.
func Start(c *ConnectionService, ctx context.Context) {
	c.ctx = ctx
}

func (c *ConnectionService) ready() error {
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

	c, err := pgx.Connect(ctx, conn.GetDSN())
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
	}
}

// find returns the stored connection with the given UUID and its 1-based
// position in the list.
func (c *ConnectionService) find(id string) (store.Connection, int, error) {
	stored, err := c.store.ListConnections(c.ctx)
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
func (c *ConnectionService) password(id string) (string, error) {
	pw, err := c.secrets.Get(id)
	if errors.Is(err, secrets.ErrNotFound) {
		return "", ErrPasswordRequired
	}
	if err != nil {
		return "", fmt.Errorf("read password: %w", err)
	}

	return pw, nil
}

// connectionWithPassword returns the saved connection with its password
// filled in, ready for GetDSN. The result must not be sent to the frontend.
func (c *ConnectionService) connectionWithPassword(id string) (model.Connection, error) {
	if err := c.ready(); err != nil {
		return model.Connection{}, err
	}

	sc, position, err := c.find(id)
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

// ListConnections returns the saved connections in the order they were added.
// It never includes passwords.
func (c *ConnectionService) ListConnections() ([]model.Connection, error) {
	if err := c.ready(); err != nil {
		return nil, err
	}

	stored, err := c.store.ListConnections(c.ctx)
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

// AddConnection checks the settings and that the server accepts the
// connection, then saves it. The password goes to the secrets store only. The
// UUID is always generated here, whatever the frontend sends.
func (c *ConnectionService) AddConnection(conn model.Connection, password string) error {
	if err := c.ready(); err != nil {
		return err
	}

	conn.Uuid = uuid.New()
	conn.Type = model.Postgres
	conn.Password = password
	if err := conn.Validate(); err != nil {
		return err
	}
	if err := c.testConn(c.ctx, conn); err != nil {
		return err
	}

	id := conn.Uuid.String()
	if err := c.secrets.Set(id, password); err != nil {
		return fmt.Errorf("store password: %w", err)
	}
	if err := c.store.SaveConnection(c.ctx, toStore(conn)); err != nil {
		_ = c.secrets.Delete(id) // do not leave an orphaned secret
		return err
	}

	return nil
}

// UpdateConnection checks the new settings and that the server accepts them,
// then saves them. An empty password keeps the stored one.
func (c *ConnectionService) UpdateConnection(conn model.Connection, password string) error {
	if err := c.ready(); err != nil {
		return err
	}

	id := conn.Uuid.String()
	existing, _, err := c.find(id)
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
	if err := c.testConn(c.ctx, conn); err != nil {
		return err
	}

	if err := c.store.SaveConnection(c.ctx, toStore(conn)); err != nil {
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
func (c *ConnectionService) refreshActive(conn model.Connection) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.active != nil && c.active.conn.Uuid == conn.Uuid {
		c.active = &activeConnection{conn: conn}
	}
}

// activeConn returns the settings of the active connection.
func (c *ConnectionService) activeConn() (model.Connection, error) {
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
func (c *ConnectionService) activeID() (uuid.UUID, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()

	if c.active == nil {
		return uuid.UUID{}, false
	}

	return c.active.conn.Uuid, true
}

// withPool runs fn with the pool of conn for database. The pool stays open
// until fn returns, even if the active connection changes meanwhile.
func (c *ConnectionService) withPool(conn model.Connection, database string, fn func(*pgxpool.Pool) error) error {
	e, err := c.acquire(c.ctx, conn, database)
	if err != nil {
		return err
	}
	defer c.release(e)

	return fn(e.pool)
}

// ListDatabase returns the databases of the active connection's server that
// accept connections, by name, each with its tables. Templates and databases
// that do not allow connections are left out. A database that cannot be opened
// (for example the user may not connect to it) is skipped rather than failing
// the whole list.
func (c *ConnectionService) ListDatabase() ([]model.Database, error) {
	conn, err := c.activeConn()
	if err != nil {
		return nil, err
	}

	var names []string
	err = c.withPool(conn, conn.EffectiveDatabase(), func(pool *pgxpool.Pool) error {
		ctx, cancel := context.WithTimeout(c.ctx, queryTimeout)
		defer cancel()

		rows, err := pool.Query(ctx, `
			SELECT datname FROM pg_database
			WHERE datallowconn AND NOT datistemplate AND has_database_privilege(datname, 'CONNECT')
			ORDER BY datname`)
		if err != nil {
			return err
		}
		names, err = pgx.CollectRows(rows, pgx.RowTo[string])
		return err
	})
	if err != nil {
		return nil, err
	}

	dbs := make([]model.Database, 0, len(names))
	for _, name := range names {
		tables, err := c.listTables(conn, name)
		if err != nil {
			continue // skipped, see above
		}
		dbs = append(dbs, model.Database{
			Name:   name,
			Tables: tables,
		})
	}

	return dbs, nil
}

// ListTableForDatabase lists the tables of a database of the active
// connection's server. An empty name means the connection's own database.
func (c *ConnectionService) ListTableForDatabase(db string) ([]string, error) {
	conn, err := c.activeConn()
	if err != nil {
		return nil, err
	}
	if db == "" {
		db = conn.EffectiveDatabase()
	}

	return c.listTables(conn, db)
}

// listTables lists the tables of the public schema of a database. A PostgreSQL
// connection cannot change database, so it uses the pool of that database.
func (c *ConnectionService) listTables(conn model.Connection, db string) ([]string, error) {
	var tables []string
	err := c.withPool(conn, db, func(pool *pgxpool.Pool) error {
		ctx, cancel := context.WithTimeout(c.ctx, queryTimeout)
		defer cancel()

		rows, err := pool.Query(ctx, `
			SELECT table_name
			FROM information_schema.tables
			WHERE table_schema = 'public'
		`)
		if err != nil {
			return err
		}
		tables, err = pgx.CollectRows(rows, pgx.RowTo[string])
		return err
	})

	return tables, err
}

type QueryResult struct {
	Columns []string        `json:"columns"`
	Rows    [][]interface{} `json:"rows"`
}

func (c *ConnectionService) Query(connUUID string, query string) (*QueryResult, error) {
	conn, err := c.connectionWithPassword(connUUID)
	if err != nil {
		return nil, err
	}

	var result *QueryResult
	err = c.withPool(conn, conn.EffectiveDatabase(), func(pool *pgxpool.Pool) error {
		rows, err := pool.Query(c.ctx, query)
		if err != nil {
			return err
		}
		defer rows.Close()

		// Get column descriptions
		fieldDescriptions := rows.FieldDescriptions()
		columns := make([]string, len(fieldDescriptions))
		for i, fd := range fieldDescriptions {
			columns[i] = string(fd.Name)
		}

		// Get all rows
		var data [][]interface{}
		for rows.Next() {
			values, err := rows.Values()
			if err != nil {
				return err
			}
			data = append(data, values)
		}
		if err := rows.Err(); err != nil {
			return err
		}

		result = &QueryResult{Columns: columns, Rows: data}
		return nil
	})
	if err != nil {
		return nil, err
	}

	return result, nil
}

func (c *ConnectionService) ListTables(connUUID string) ([]string, error) {
	conn, err := c.connectionWithPassword(connUUID)
	if err != nil {
		return nil, err
	}

	return c.listTables(conn, conn.EffectiveDatabase())
}

type TableInfo struct {
	Name    string   `json:"name"`
	Columns []string `json:"columns"`
}

func (c *ConnectionService) GetTableInfo(connUUID string) ([]TableInfo, error) {
	conn, err := c.connectionWithPassword(connUUID)
	if err != nil {
		return nil, err
	}

	var tables []TableInfo
	err = c.withPool(conn, conn.EffectiveDatabase(), func(pool *pgxpool.Pool) error {
		// Query to get all tables and their columns
		rows, err := pool.Query(c.ctx, `
			SELECT
				t.table_name,
				array_agg(c.column_name::text ORDER BY c.ordinal_position) as columns
			FROM
				information_schema.tables t
				JOIN information_schema.columns c ON c.table_name = t.table_name
			WHERE
				t.table_schema = 'public'
				AND c.table_schema = 'public'
			GROUP BY
				t.table_name
		`)
		if err != nil {
			return err
		}
		defer rows.Close()

		for rows.Next() {
			var table TableInfo
			var columns []string
			if err := rows.Scan(&table.Name, &columns); err != nil {
				return err
			}
			table.Columns = columns
			tables = append(tables, table)
		}

		return rows.Err()
	})
	if err != nil {
		return nil, err
	}

	return tables, nil
}

// SetActiveConnection makes a saved connection the active one. If its server
// cannot be reached, the previous connection stays active. Only the UUID of
// conn is used: the saved settings and the password come from the local
// storage, so a stored password cannot be sent to a server the user did not
// save. It returns ErrPasswordRequired when no password is stored. The pools of
// the previous connection are closed once nothing uses them.
func (c *ConnectionService) SetActiveConnection(conn model.Connection) error {
	id := conn.Uuid.String()
	if err := c.ready(); err != nil {
		return err
	}
	if _, err := c.password(id); err != nil {
		return err // before looking further, so nothing tries to connect
	}
	conn, err := c.connectionWithPassword(id)
	if err != nil {
		return err
	}

	c.switchMu.Lock()
	defer c.switchMu.Unlock()

	e, err := c.acquire(c.ctx, conn, conn.EffectiveDatabase())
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

// Close closes every pool, waiting briefly for pending requests. It is a
// function rather than a method so that Wails does not expose it to the
// frontend.
func Close(c *ConnectionService) {
	c.switchMu.Lock()
	defer c.switchMu.Unlock()

	c.swapActive(nil)
	c.closePools(closeTimeout)
}

// swapActive installs next and returns the connection it replaced.
func (c *ConnectionService) swapActive(next *activeConnection) *activeConnection {
	c.mu.Lock()
	defer c.mu.Unlock()

	previous := c.active
	c.active = next

	return previous
}
