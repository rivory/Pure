package schema

import (
	"context"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Definitions is what a relation is made of, as the server writes it in SQL. It
// is read for one relation at a time, when its structure is shown.
type Definitions struct {
	// Definition is the SELECT of a view or materialized view, as
	// pg_get_viewdef prints it, without the closing semicolon. Empty for the
	// other kinds.
	Definition  string            `json:"definition,omitempty"`
	Constraints []NamedDefinition `json:"constraints"`
	Indexes     []NamedDefinition `json:"indexes"`
}

// NamedDefinition is a constraint ("PRIMARY KEY (id)") or an index ("CREATE
// INDEX ...") with its name.
type NamedDefinition struct {
	Name       string `json:"name"`
	Definition string `json:"definition"`
}

const (
	viewDefinitionSQL = `
		SELECT COALESCE(pg_get_viewdef(c.oid, true), '')
		FROM pg_class c
		WHERE c.oid = $1 AND c.relkind IN ('v', 'm')`

	constraintDefinitionsSQL = `
		SELECT conname::text, pg_get_constraintdef(oid)
		FROM pg_constraint
		WHERE conrelid = $1 AND contype IN ('p', 'u', 'f', 'c', 'x')
		ORDER BY contype, conname`

	indexDefinitionsSQL = `
		SELECT c.relname::text, pg_get_indexdef(i.indexrelid)
		FROM pg_index i
		JOIN pg_class c ON c.oid = i.indexrelid
		WHERE i.indrelid = $1
		ORDER BY c.relname`
)

// Definitions reads the definitions of a relation of a database of a saved
// connection (its own database when database is empty). A relation that is gone
// has none.
func (s *Service) Definitions(ctx context.Context, connUUID, database string, oid uint32) (*Definitions, error) {
	c, err := s.conns.Resolve(ctx, connUUID)
	if err != nil {
		return nil, err
	}
	if database == "" {
		database = c.EffectiveDatabase()
	}

	defs := &Definitions{}
	err = s.conns.WithPool(ctx, c, database, func(pool *pgxpool.Pool) error {
		ctx, cancel := context.WithTimeout(ctx, queryTimeout)
		defer cancel()

		var batch pgx.Batch
		batch.Queue(viewDefinitionSQL, oid).Query(func(rows pgx.Rows) error {
			views, err := pgx.CollectRows(rows, pgx.RowTo[string])
			if len(views) > 0 {
				defs.Definition = strings.TrimSuffix(strings.TrimSpace(views[0]), ";")
			}
			return err
		})
		batch.Queue(constraintDefinitionsSQL, oid).Query(func(rows pgx.Rows) (err error) {
			defs.Constraints, err = pgx.CollectRows(rows, pgx.RowToStructByPos[NamedDefinition])
			return err
		})
		batch.Queue(indexDefinitionsSQL, oid).Query(func(rows pgx.Rows) (err error) {
			defs.Indexes, err = pgx.CollectRows(rows, pgx.RowToStructByPos[NamedDefinition])
			return err
		})

		tx, err := pool.BeginTx(ctx, readTx)
		if err != nil {
			return err
		}
		defer tx.Rollback(context.WithoutCancel(ctx)) //nolint:errcheck // read only

		return tx.SendBatch(ctx, &batch).Close()
	})
	if err != nil {
		return nil, err
	}

	return defs, nil
}
