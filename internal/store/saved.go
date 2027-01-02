package store

import (
	"context"
	"database/sql"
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
	// ErrNoConnection: the connection of the saved query was deleted.
	ErrNoConnection = errors.New("no such connection")
)

// SavedQuery is a script kept under a name, for one connection.
type SavedQuery struct {
	// ID is 0 for one that has not been saved yet.
	ID           int64  `json:"id"`
	ConnectionID string `json:"connectionId"`
	Name         string `json:"name"`
	SQL          string `json:"sql"`
	// SavedAt is when its SQL was last written, in Unix milliseconds.
	SavedAt int64 `json:"savedAt"`
}

// DeletedQuery is all that was known of a saved query, so that its deletion can
// be undone.
type DeletedQuery struct {
	// Query.ID is 0 when there was nothing to delete.
	Query     SavedQuery `json:"query"`
	Origin    string     `json:"origin"`
	CreatedAt string     `json:"createdAt"`
	UpdatedAt string     `json:"updatedAt"`
}

// SaveQuery adds a saved query, or replaces the SQL of the one with the ID,
// which has to be of that connection and name still.
func (s *Store) SaveQuery(ctx context.Context, q SavedQuery) (SavedQuery, error) {
	saved := time.Now()
	now := formatTime(saved)
	q.SavedAt = saved.UnixMilli()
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

	if err := s.nameFree(ctx, q); err != nil {
		return q, err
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

// nameFree is ErrNameTaken when another saved query of the connection has the
// name, in any case of letters.
func (s *Store) nameFree(ctx context.Context, q SavedQuery) error {
	var taken bool
	if err := s.db.QueryRowContext(ctx, `
		SELECT EXISTS (SELECT 1 FROM saved_queries
			WHERE connection_id = ? AND lower(name) = lower(?) AND id <> ?)`,
		q.ConnectionID, q.Name, q.ID).Scan(&taken); err != nil {
		return fmt.Errorf("look for a saved query: %w", err)
	}
	if taken {
		return ErrNameTaken
	}
	return nil
}

// RenameSaved gives a saved query another name. The time it was saved stays: it
// is that of its SQL.
func (s *Store) RenameSaved(ctx context.Context, id int64, name string) error {
	q := SavedQuery{ID: id, Name: name}
	err := s.db.QueryRowContext(ctx,
		"SELECT COALESCE(connection_id, '') FROM saved_queries WHERE id = ?", id).Scan(&q.ConnectionID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNoSavedQuery
	}
	if err != nil {
		return fmt.Errorf("rename saved query: %w", err)
	}
	if err := s.nameFree(ctx, q); err != nil {
		return err
	}
	if _, err := s.db.ExecContext(ctx,
		"UPDATE saved_queries SET name = ? WHERE id = ?", name, id); err != nil {
		return fmt.Errorf("rename saved query: %w", err)
	}
	return nil
}

// unixMilli is a stored time in Unix milliseconds, 0 when it is missing.
func unixMilli(stored string) int64 {
	t, err := parseTime(stored)
	if err != nil {
		return 0
	}
	return t.UnixMilli()
}

// SearchSaved lists the saved queries of a connection whose name or SQL holds
// needle, by name.
func (s *Store) SearchSaved(ctx context.Context, connectionID, needle string, limit int) ([]SavedQuery, error) {
	like := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(needle) + "%"
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, connection_id, name, sql, updated_at FROM saved_queries
		WHERE connection_id = ? AND (name LIKE ? ESCAPE '\' OR sql LIKE ? ESCAPE '\')
		ORDER BY lower(name) LIMIT ?`, connectionID, like, like, limit)
	if err != nil {
		return nil, fmt.Errorf("search saved queries: %w", err)
	}
	defer rows.Close()

	out := []SavedQuery{}
	for rows.Next() {
		var (
			q     SavedQuery
			saved sql.NullString
		)
		if err := rows.Scan(&q.ID, &q.ConnectionID, &q.Name, &q.SQL, &saved); err != nil {
			return nil, err
		}
		q.SavedAt = unixMilli(saved.String)
		out = append(out, q)
	}
	return out, rows.Err()
}

// DeleteSaved removes a saved query and returns what it was, for RestoreSaved.
// One that is not there is not an error.
func (s *Store) DeleteSaved(ctx context.Context, id int64) (DeletedQuery, error) {
	var d DeletedQuery
	err := s.db.QueryRowContext(ctx, `
		DELETE FROM saved_queries WHERE id = ?
		RETURNING id, COALESCE(connection_id, ''), COALESCE(name, ''), sql, origin,
			COALESCE(created_at, ''), COALESCE(updated_at, '')`, id).
		Scan(&d.Query.ID, &d.Query.ConnectionID, &d.Query.Name, &d.Query.SQL,
			&d.Origin, &d.CreatedAt, &d.UpdatedAt)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return DeletedQuery{}, fmt.Errorf("delete saved query: %w", err)
	}
	d.Query.SavedAt = unixMilli(d.UpdatedAt)
	return d, nil
}

// RestoreSaved puts a deleted saved query back as it was. It keeps its ID,
// unless a query saved meanwhile was given the same one: SQLite uses the highest
// again once its row is gone.
func (s *Store) RestoreSaved(ctx context.Context, d DeletedQuery) (SavedQuery, error) {
	q := d.Query
	var known bool
	if err := s.db.QueryRowContext(ctx,
		"SELECT EXISTS (SELECT 1 FROM connections WHERE id = ?)", q.ConnectionID).Scan(&known); err != nil {
		return q, fmt.Errorf("restore saved query: %w", err)
	}
	if !known {
		return q, ErrNoConnection
	}
	// Under ID 0 no row is left out of the search: the one that has the ID now is
	// another query.
	if err := s.nameFree(ctx, SavedQuery{ConnectionID: q.ConnectionID, Name: q.Name}); err != nil {
		return q, err
	}
	res, err := s.db.ExecContext(ctx, `
		INSERT INTO saved_queries (id, connection_id, name, sql, origin, created_at, updated_at)
		VALUES ((SELECT ?1 WHERE NOT EXISTS (SELECT 1 FROM saved_queries WHERE id = ?1)), ?2, ?3, ?4, ?5, ?6, ?7)`,
		q.ID, q.ConnectionID, q.Name, q.SQL, d.Origin, d.CreatedAt, d.UpdatedAt)
	if err != nil {
		return q, fmt.Errorf("restore saved query: %w", err)
	}
	q.ID, err = res.LastInsertId()
	return q, err
}
