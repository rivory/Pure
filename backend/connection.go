package backend

import (
	"context"
	"errors"
	"fmt"
	"pureSQL/backend/model"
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
}

type activeConnection struct {
	model.ActiveConnection
	inUse sync.WaitGroup
}

// retire closes the pool once nothing is using it. Closing it earlier would
// cancel connections that pending requests are still opening.
func (a *activeConnection) retire() {
	a.inUse.Wait()
	a.Pool.Close()
}

// NewConnectionService returns a service that keeps connection details in st
// and passwords in sec. The caller owns both and closes them after Close.
func NewConnectionService(st *store.Store, sec secrets.Store) *ConnectionService {
	return &ConnectionService{
		ctx:      context.Background(),
		store:    st,
		secrets:  sec,
		testConn: TestConnection,
	}
}

// NewUnavailable returns a service whose storage backed methods all fail with
// ErrUnavailable wrapping cause. It lets the application start, and tell the
// user what is wrong, when the local storage cannot be opened.
func NewUnavailable(cause error) *ConnectionService {
	return &ConnectionService{ctx: context.Background(), startErr: cause}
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

// AddConnection checks that the server accepts the connection, then saves it.
// The password goes to the secrets store only. The UUID is always generated
// here, whatever the frontend sends.
func (c *ConnectionService) AddConnection(conn model.Connection, password string) error {
	if err := c.ready(); err != nil {
		return err
	}

	conn.Uuid = uuid.New()
	conn.Type = model.Postgres
	conn.Password = password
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

// UpdateConnection checks that the server accepts the new settings, then saves
// them. An empty password keeps the stored one.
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

	return nil
}

// withActive runs fn against the active connection, whose pool stays open until
// fn returns, even if another connection becomes active in the meantime.
func (c *ConnectionService) withActive(fn func(model.ActiveConnection) error) error {
	c.mu.RLock()
	active := c.active
	if active != nil {
		active.inUse.Add(1)
	}
	c.mu.RUnlock()

	if active == nil {
		return errors.New("no active connection")
	}
	defer active.inUse.Done()

	return fn(active.ActiveConnection)
}

func (c *ConnectionService) ListDatabase() ([]model.Database, error) {
	var server model.Connection
	var names []string

	err := c.withActive(func(active model.ActiveConnection) error {
		ctx, cancel := context.WithTimeout(c.ctx, queryTimeout)
		defer cancel()

		rows, err := active.Pool.Query(ctx, "SELECT datname FROM pg_database;")
		if err != nil {
			return err
		}
		server = active.Connection
		names, err = pgx.CollectRows(rows, pgx.RowTo[string])
		return err
	})
	if err != nil {
		return nil, err
	}

	var dbs []model.Database
	for _, name := range names {
		tables, err := c.listTables(server, name)
		if err != nil {
			continue // TODO: find a way to not try to list table for db that are not needed (template etc...)
		}
		dbs = append(dbs, model.Database{
			Name:   name,
			Tables: tables,
		})
	}

	return dbs, nil
}

func (c *ConnectionService) ListTableForDatabase(db string) ([]string, error) {
	var server model.Connection

	err := c.withActive(func(active model.ActiveConnection) error {
		server = active.Connection
		return nil
	})
	if err != nil {
		return nil, err
	}

	return c.listTables(server, db)
}

// listTables opens a short-lived connection, because a PostgreSQL connection
// cannot change database.
func (c *ConnectionService) listTables(server model.Connection, db string) ([]string, error) {
	config, err := pgx.ParseConfig(server.GetDSN())
	if err != nil {
		return nil, err
	}
	config.Database = db
	config.ConnectTimeout = connectTimeout

	ctx, cancel := context.WithTimeout(c.ctx, queryTimeout)
	defer cancel()

	conn, err := pgx.ConnectConfig(ctx, config)
	if err != nil {
		return nil, err
	}
	defer conn.Close(ctx)

	// Query to get all table names
	rows, err := conn.Query(ctx, `
		SELECT table_name 
		FROM information_schema.tables 
		WHERE table_schema = 'public'
	`)
	if err != nil {
		return nil, err
	}

	return pgx.CollectRows(rows, pgx.RowTo[string])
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

	// Connect to database
	db, err := pgx.Connect(c.ctx, conn.GetDSN())
	if err != nil {
		return nil, err
	}
	defer db.Close(c.ctx)

	// Execute query
	rows, err := db.Query(c.ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	// Get column descriptions
	fieldDescriptions := rows.FieldDescriptions()
	columns := make([]string, len(fieldDescriptions))
	for i, fd := range fieldDescriptions {
		columns[i] = string(fd.Name)
	}

	// Get all rows
	var result [][]interface{}
	for rows.Next() {
		values, err := rows.Values()
		if err != nil {
			return nil, err
		}
		result = append(result, values)
	}

	return &QueryResult{
		Columns: columns,
		Rows:    result,
	}, nil
}

func (c *ConnectionService) ListTables(connUUID string) ([]string, error) {
	conn, err := c.connectionWithPassword(connUUID)
	if err != nil {
		return nil, err
	}

	// Connect to database
	db, err := pgx.Connect(c.ctx, conn.GetDSN())
	if err != nil {
		return nil, err
	}
	defer db.Close(c.ctx)

	// Query to get all table names
	rows, err := db.Query(c.ctx, `
		SELECT table_name 
		FROM information_schema.tables 
		WHERE table_schema = 'public'
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var tables []string
	for rows.Next() {
		var tableName string
		if err := rows.Scan(&tableName); err != nil {
			return nil, err
		}
		tables = append(tables, tableName)
	}

	return tables, nil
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
	// Connect to database
	db, err := pgx.Connect(c.ctx, conn.GetDSN())
	if err != nil {
		return nil, err
	}
	defer db.Close(c.ctx)

	// Query to get all tables and their columns
	rows, err := db.Query(c.ctx, `
		SELECT 
			t.table_name,
			array_agg(c.column_name::text) as columns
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
		return nil, err
	}
	defer rows.Close()

	var tables []TableInfo
	for rows.Next() {
		var table TableInfo
		var columns []string
		if err := rows.Scan(&table.Name, &columns); err != nil {
			return nil, err
		}
		table.Columns = columns
		tables = append(tables, table)
	}

	return tables, nil
}

// SetActiveConnection replaces the active connection pool. If the new server
// cannot be reached, the previous pool stays active. Only the UUID of conn is
// used: the saved settings and the password come from the local storage, so a
// stored password cannot be sent to a server the user did not save. It returns
// ErrPasswordRequired when no password is stored.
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

	pool, err := openPool(c.ctx, conn)
	if err != nil {
		return err
	}

	previous := c.swapActive(&activeConnection{
		ActiveConnection: model.ActiveConnection{Connection: conn, Pool: pool},
	})
	if previous != nil {
		go previous.retire() // do not make the caller wait for pending requests
	}

	return nil
}

// Close releases the active connection pool, waiting briefly for pending
// requests. It is a function rather than a method so that Wails does not expose
// it to the frontend.
func Close(c *ConnectionService) {
	c.switchMu.Lock()
	defer c.switchMu.Unlock()

	previous := c.swapActive(nil)
	if previous == nil {
		return
	}

	done := make(chan struct{})
	go func() {
		previous.retire()
		close(done)
	}()

	select {
	case <-done:
	case <-time.After(closeTimeout):
	}
}

// swapActive installs next and returns the connection it replaced.
func (c *ConnectionService) swapActive(next *activeConnection) *activeConnection {
	c.mu.Lock()
	defer c.mu.Unlock()

	previous := c.active
	c.active = next

	return previous
}

// openPool returns a pool that has reached the server at least once. The pool
// discards dead connections and opens new ones as needed.
func openPool(ctx context.Context, conn model.Connection) (*pgxpool.Pool, error) {
	config, err := pgxpool.ParseConfig(conn.GetDSN())
	if err != nil {
		return nil, err
	}
	config.ConnConfig.ConnectTimeout = connectTimeout
	config.MaxConns = 4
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
