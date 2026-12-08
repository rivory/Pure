// Package query runs SQL on a saved connection. The frontend does not call it
// yet: the query engine comes with stage S1.
package query

import (
	"context"

	"pureSQL/internal/conn"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Service runs statements through the pools of a conn.Service.
type Service struct {
	conns *conn.Service
}

// New returns a service that works on the connections of conns.
func New(conns *conn.Service) *Service {
	return &Service{conns: conns}
}

// QueryResult is the outcome of a statement that returns rows.
type QueryResult struct {
	Columns []string        `json:"columns"`
	Rows    [][]interface{} `json:"rows"`
}

// Query runs a statement in the database of the saved connection connUUID and
// returns all its rows.
func (s *Service) Query(ctx context.Context, connUUID string, query string) (*QueryResult, error) {
	c, err := s.conns.Resolve(ctx, connUUID)
	if err != nil {
		return nil, err
	}

	var result *QueryResult
	err = s.conns.WithPool(ctx, c, c.EffectiveDatabase(), func(pool *pgxpool.Pool) error {
		rows, err := pool.Query(ctx, query)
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
