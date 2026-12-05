package backend

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"pureSQL/backend/model"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	FILE_STORAGE_PATH = "./connection.json"

	connectTimeout = 10 * time.Second
	queryTimeout   = 30 * time.Second
	closeTimeout   = 2 * time.Second
)

type ConnectionService struct {
	ctx         context.Context
	Connections []model.Connection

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

func NewConnectionService() *ConnectionService {
	return &ConnectionService{}
}

func (c *ConnectionService) Startup(ctx context.Context) {
	c.ctx = ctx
	c.read()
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

func (c *ConnectionService) ListConnections() []model.Connection {
	return c.Connections
}

func (c *ConnectionService) AddConnection(name, username, password, host string, port int) error {
	id := 1
	if len(c.Connections) > 0 {
		id = len(c.Connections) + 1
	}

	conn := model.Connection{
		ID:       id,
		Uuid:     uuid.New(),
		Name:     name,
		Type:     model.Postgres,
		Host:     host,
		Port:     port,
		Username: username,
		Password: password,
	}
	err := TestConnection(c.ctx, conn)
	if err != nil {
		return err
	}

	c.Connections = append(c.Connections, conn)
	c.save()

	return nil
}

func (c *ConnectionService) UpdateConnection(conn model.Connection) error {
	// First test if the connection is valid
	err := TestConnection(c.ctx, conn)
	if err != nil {
		return err
	}

	// Find and update the connection in the list
	found := false
	for i, existingConn := range c.Connections {
		if existingConn.Uuid == conn.Uuid {
			c.Connections[i] = conn
			found = true
			break
		}
	}

	if !found {
		return fmt.Errorf("connection with UUID %s not found", conn.Uuid)
	}

	// Save the updated connections
	c.save()

	return nil
}

func (c *ConnectionService) read() error {
	fd, err := os.Open(FILE_STORAGE_PATH)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}

	b, err := io.ReadAll(fd)
	if err != nil {
		return err
	}

	var conns []model.Connection
	err = json.Unmarshal(b, &conns)
	if err != nil {
		return err
	}

	c.Connections = conns

	return nil
}

func (c *ConnectionService) save() error {
	fd, err := os.Create(FILE_STORAGE_PATH)
	if err != nil {
		return err
	}

	j, err := json.Marshal(c.Connections)
	if err != nil {
		return err
	}

	_, err = fd.Write(j)
	if err != nil {
		return err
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
	// Find the connection
	var conn model.Connection
	for _, c := range c.Connections {
		if c.Uuid.String() == connUUID {
			conn = c
			break
		}
	}
	if conn.Uuid.String() == "" {
		return nil, fmt.Errorf("connection not found")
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
	// Find the connection
	var conn model.Connection
	for _, c := range c.Connections {
		if c.Uuid.String() == connUUID {
			conn = c
			break
		}
	}
	if conn.Uuid.String() == "" {
		return nil, fmt.Errorf("connection not found")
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
	// Find the connection
	var conn model.Connection
	for _, c := range c.Connections {
		if c.Uuid.String() == connUUID {
			conn = c
			break
		}
	}
	if conn.Uuid.String() == "" {
		return nil, fmt.Errorf("connection not found")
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
// cannot be reached, the previous pool stays active.
func (c *ConnectionService) SetActiveConnection(conn model.Connection) error {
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
