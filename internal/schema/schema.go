// Package schema reads the structure of the databases of a server: which
// databases there are, and a snapshot of the tables, columns and keys of one.
package schema

import (
	"context"
	"sync"
	"time"

	"pureSQL/internal/conn"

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

// databaseNamesSQL lists the databases the role may connect to. It runs outside
// readTx, so it names the schema of what it calls.
const databaseNamesSQL = `
	SELECT datname FROM pg_catalog.pg_database
	WHERE datallowconn AND NOT datistemplate AND pg_catalog.has_database_privilege(oid, 'CONNECT')
	ORDER BY datname`
