package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"
)

// MaxHistory is how many runs are kept for a connection.
const MaxHistory = 1000

// HistoryEntry is one run of a script.
type HistoryEntry struct {
	ID           int64  `json:"id"`
	ConnectionID string `json:"connectionId"`
	Database     string `json:"database"`
	SQL          string `json:"sql"`
	// StartedAt is in Unix milliseconds.
	StartedAt  int64 `json:"startedAt"`
	DurationMs int64 `json:"durationMs"`
	Rows       int64 `json:"rows"`
	// Error is why it failed, "" when it did not.
	Error string `json:"error"`
}

// AddHistory records a run and drops the oldest ones of its connection over
// MaxHistory.
func (s *Store) AddHistory(ctx context.Context, e HistoryEntry) error {
	var errText any
	if e.Error != "" {
		errText = e.Error
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO query_history (connection_id, database, sql, started_at, duration_ms, rows, error)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		e.ConnectionID, e.Database, e.SQL, formatTime(time.UnixMilli(e.StartedAt)), e.DurationMs, e.Rows, errText)
	if err != nil {
		return fmt.Errorf("record history: %w", err)
	}
	_, err = s.db.ExecContext(ctx, `
		DELETE FROM query_history WHERE connection_id = ? AND id <= (
			SELECT id FROM query_history WHERE connection_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)`,
		e.ConnectionID, e.ConnectionID, MaxHistory)
	if err != nil {
		return fmt.Errorf("trim history: %w", err)
	}
	return nil
}

// SearchHistory lists the runs of a connection whose SQL holds needle, without
// regard to case (of ASCII letters), the newest first. A script run again is
// listed once, as it went the last time. `before` is the ID of the last one
// already listed, to go on from there, or 0 to start.
func (s *Store) SearchHistory(ctx context.Context, connectionID, needle string, before int64, limit int) ([]HistoryEntry, error) {
	like := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(needle) + "%"
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, connection_id, database, sql, started_at, duration_ms, rows, error
		FROM query_history WHERE id IN (
			SELECT MAX(id) FROM query_history
			WHERE connection_id = ?1 AND sql LIKE ?2 ESCAPE '\'
			GROUP BY database, sql)
			AND (?3 = 0 OR id < ?3)
		ORDER BY id DESC LIMIT ?4`, connectionID, like, before, limit)
	if err != nil {
		return nil, fmt.Errorf("search history: %w", err)
	}
	defer rows.Close()

	out := []HistoryEntry{}
	for rows.Next() {
		var (
			e                          HistoryEntry
			database, started, errText sql.NullString
			duration, count            sql.NullInt64
		)
		if err := rows.Scan(&e.ID, &e.ConnectionID, &database, &e.SQL, &started, &duration, &count, &errText); err != nil {
			return nil, err
		}
		e.Database, e.Error = database.String, errText.String
		e.DurationMs, e.Rows = duration.Int64, count.Int64
		e.StartedAt = unixMilli(started.String)
		out = append(out, e)
	}
	return out, rows.Err()
}
