package store

import (
	"context"
	"fmt"

	"pureSQL/internal/model"
)

// ListTabs returns the saved query tabs in their order.
func (s *Store) ListTabs(ctx context.Context) ([]model.Tab, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, title, database, connection_id, query_text, tx_open, is_active, saved_query_id
		FROM editor_tabs ORDER BY position`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []model.Tab{}
	for rows.Next() {
		var t model.Tab
		if err := rows.Scan(&t.ID, &t.Title, &t.Database, &t.ConnectionID, &t.QueryText, &t.TxOpen, &t.Active, &t.SavedID); err != nil {
			return nil, err
		}
		out = append(out, t)
	}

	return out, rows.Err()
}

// ReplaceTabs saves these tabs, in this order, instead of the ones saved
// before. On an error the saved ones stay as they were.
func (s *Store) ReplaceTabs(ctx context.Context, tabs []model.Tab) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit

	if _, err := tx.ExecContext(ctx, "DELETE FROM editor_tabs"); err != nil {
		return err
	}
	for i, t := range tabs {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO editor_tabs (id, position, title, database, connection_id, query_text, tx_open, is_active, saved_query_id)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			t.ID, i, t.Title, t.Database, t.ConnectionID, t.QueryText, t.TxOpen, t.Active, t.SavedID); err != nil {
			return fmt.Errorf("save tab %s: %w", t.ID, err)
		}
	}

	return tx.Commit()
}
