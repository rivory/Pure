package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
)

var (
	// ErrNameTaken: the connection already has a saved query of that name.
	ErrNameTaken = errors.New("name taken")
	// ErrNoSavedQuery: the saved query to change is not there.
	ErrNoSavedQuery = errors.New("no such saved query")
)

// SavedQuery is a script kept under a name, for one connection.
type SavedQuery struct {
	// ID is 0 for one that has not been saved yet.
	ID           int64  `json:"id"`
	ConnectionID string `json:"connectionId"`
	Name         string `json:"name"`
	SQL          string `json:"sql"`
}

// SaveQuery adds a saved query, or replaces the SQL of the one with the ID,
// which has to be of that connection and name still.
func (s *Store) SaveQuery(ctx context.Context, q SavedQuery) (SavedQuery, error) {
	now := formatTime(time.Now())
	if q.ID != 0 {
		res, err := s.db.ExecContext(ctx, `
			UPDATE saved_queries SET sql = ?, updated_at = ?
			WHERE id = ? AND connection_id = ? AND name = ?`,
			q.SQL, now, q.ID, q.ConnectionID, q.Name)
		if err != nil {
			return q, fmt.Errorf("save query: %w", err)
		}
		if n, err := res.RowsAffected(); err != nil || n == 0 {
			return q, ErrNoSavedQuery
		}
		return q, nil
	}

	var taken bool
	if err := s.db.QueryRowContext(ctx,
		"SELECT EXISTS (SELECT 1 FROM saved_queries WHERE connection_id = ? AND lower(name) = lower(?))",
		q.ConnectionID, q.Name).Scan(&taken); err != nil {
		return q, fmt.Errorf("save query: %w", err)
	}
	if taken {
		return q, ErrNameTaken
	}
	res, err := s.db.ExecContext(ctx, `
		INSERT INTO saved_queries (connection_id, name, sql, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?)`, q.ConnectionID, q.Name, q.SQL, now, now)
	if err != nil {
		return q, fmt.Errorf("save query: %w", err)
	}
	q.ID, err = res.LastInsertId()
	return q, err
}

// SearchSaved lists the saved queries of a connection whose name or SQL holds
// needle, by name.
func (s *Store) SearchSaved(ctx context.Context, connectionID, needle string, limit int) ([]SavedQuery, error) {
	like := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(needle) + "%"
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, connection_id, name, sql FROM saved_queries
		WHERE connection_id = ? AND (name LIKE ? ESCAPE '\' OR sql LIKE ? ESCAPE '\')
		ORDER BY lower(name) LIMIT ?`, connectionID, like, like, limit)
	if err != nil {
		return nil, fmt.Errorf("search saved queries: %w", err)
	}
	defer rows.Close()

	out := []SavedQuery{}
	for rows.Next() {
		var q SavedQuery
		if err := rows.Scan(&q.ID, &q.ConnectionID, &q.Name, &q.SQL); err != nil {
			return nil, err
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

// DeleteSaved removes a saved query. One that is not there is not an error.
func (s *Store) DeleteSaved(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, "DELETE FROM saved_queries WHERE id = ?", id)
	return err
}
