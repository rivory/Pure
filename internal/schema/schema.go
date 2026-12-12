// Package schema reads the structure of the databases of a server: which
// databases, tables and columns there are.
package schema

import (
	"context"
	"sync"
	"time"

	"pureSQL/internal/conn"
	"pureSQL/internal/model"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// queryTimeout bounds each catalog query.
const queryTimeout = 30 * time.Second

// Service reads schemas through the pools of a conn.Service.
type Service struct {
	conns *conn.Service

	// Snapshots by connection and database, see cache.go.
	cacheMu sync.Mutex
	cache   map[snapshotKey]*cached
}

// New returns a service that works on the connections of conns.
func New(conns *conn.Service) *Service {
	s := &Service{conns: conns}
	conns.OnRetire(s.forget)

	return s
}

// TableInfo is a table with its column names, in order.
type TableInfo struct {
	Name    string   `json:"name"`
	Columns []string `json:"columns"`
}

// Databases returns the databases of the active connection's server that
// accept connections, by name, each with its tables. Templates and databases
// that do not allow connections are left out. A database that cannot be opened
// (for example the user may not connect to it) is skipped rather than failing
// the whole list.
func (s *Service) Databases(ctx context.Context) ([]model.Database, error) {
	c, err := s.conns.Active(ctx)
	if err != nil {
		return nil, err
	}

	var names []string
	err = s.conns.WithPool(ctx, c, c.EffectiveDatabase(), func(pool *pgxpool.Pool) error {
		ctx, cancel := context.WithTimeout(ctx, queryTimeout)
		defer cancel()

		rows, err := pool.Query(ctx, databaseNamesSQL)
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
		tables, err := s.tables(ctx, c, name)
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

// DatabaseNames returns the names of the databases of a saved connection's
// server that accept connections, in order. Templates and databases that do not
// allow connections are left out.
func (s *Service) DatabaseNames(ctx context.Context, connUUID string) ([]string, error) {
	c, err := s.conns.Resolve(ctx, connUUID)
	if err != nil {
		return nil, err
	}

	names := []string{}
	err = s.conns.WithPool(ctx, c, c.EffectiveDatabase(), func(pool *pgxpool.Pool) error {
		ctx, cancel := context.WithTimeout(ctx, queryTimeout)
		defer cancel()

		rows, err := pool.Query(ctx, databaseNamesSQL)
		if err != nil {
			return err
		}
		names, err = pgx.CollectRows(rows, pgx.RowTo[string])
		return err
	})

	return names, err
}

// databaseNamesSQL lists the databases the role may connect to.
const databaseNamesSQL = `
	SELECT datname FROM pg_database
	WHERE datallowconn AND NOT datistemplate AND has_database_privilege(datname, 'CONNECT')
	ORDER BY datname`

// TablesFor lists the tables of a database of the active connection's server.
// An empty name means the connection's own database.
func (s *Service) TablesFor(ctx context.Context, db string) ([]string, error) {
	c, err := s.conns.Active(ctx)
	if err != nil {
		return nil, err
	}
	if db == "" {
		db = c.EffectiveDatabase()
	}

	return s.tables(ctx, c, db)
}

// Tables lists the tables of the connection's own database. connUUID is the
// UUID of a saved connection.
func (s *Service) Tables(ctx context.Context, connUUID string) ([]string, error) {
	c, err := s.conns.Resolve(ctx, connUUID)
	if err != nil {
		return nil, err
	}

	return s.tables(ctx, c, c.EffectiveDatabase())
}

// tables lists the tables of the public schema of a database. A PostgreSQL
// connection cannot change database, so it uses the pool of that database.
func (s *Service) tables(ctx context.Context, c model.Connection, db string) ([]string, error) {
	var tables []string
	err := s.conns.WithPool(ctx, c, db, func(pool *pgxpool.Pool) error {
		ctx, cancel := context.WithTimeout(ctx, queryTimeout)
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

// TableInfo returns every table of the connection's own database with its
// columns. connUUID is the UUID of a saved connection.
func (s *Service) TableInfo(ctx context.Context, connUUID string) ([]TableInfo, error) {
	c, err := s.conns.Resolve(ctx, connUUID)
	if err != nil {
		return nil, err
	}

	var tables []TableInfo
	err = s.conns.WithPool(ctx, c, c.EffectiveDatabase(), func(pool *pgxpool.Pool) error {
		// Query to get all tables and their columns
		rows, err := pool.Query(ctx, `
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
