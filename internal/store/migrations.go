package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// ErrSchemaTooNew is returned by Open when the database was written by a newer
// version of the application than this binary.
var ErrSchemaTooNew = errors.New("database schema is newer than this version of pureSQL supports")

// migrations are applied in order. The schema version of a database is the
// number of migrations applied to it, stored in PRAGMA user_version. Never edit
// or reorder an entry that has shipped: append a new one.
var migrations = []string{
	// v1
	`
CREATE TABLE connections (
	id         TEXT PRIMARY KEY,
	seq        INTEGER NOT NULL,
	name       TEXT NOT NULL,
	type       TEXT NOT NULL,
	host       TEXT NOT NULL,
	port       INTEGER NOT NULL,
	username   TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE settings (
	key   TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE query_history (
	id            INTEGER PRIMARY KEY,
	connection_id TEXT REFERENCES connections(id) ON DELETE SET NULL,
	database      TEXT,
	sql           TEXT NOT NULL,
	origin        TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user', 'ai')),
	started_at    TEXT,
	duration_ms   INTEGER,
	rows          INTEGER,
	error         TEXT
);

CREATE TABLE saved_queries (
	id            INTEGER PRIMARY KEY,
	connection_id TEXT REFERENCES connections(id) ON DELETE SET NULL,
	name          TEXT,
	sql           TEXT NOT NULL,
	origin        TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user', 'ai')),
	created_at    TEXT,
	updated_at    TEXT
);
`,
}

// migrate brings db up to the latest version of steps. Each step runs in its
// own transaction together with the version bump, so a failed step leaves the
// database at the previous version.
func migrate(ctx context.Context, db *sql.DB, steps []string) error {
	current, err := schemaVersion(ctx, db)
	if err != nil {
		return err
	}
	if current > len(steps) {
		return fmt.Errorf("%w (database is v%d, supported up to v%d)", ErrSchemaTooNew, current, len(steps))
	}

	for v := current; v < len(steps); v++ {
		if err := applyStep(ctx, db, v+1, steps[v]); err != nil {
			return fmt.Errorf("migrate to v%d: %w", v+1, err)
		}
	}

	return nil
}

func applyStep(ctx context.Context, db *sql.DB, version int, stmt string) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit

	if _, err := tx.ExecContext(ctx, stmt); err != nil {
		return err
	}
	// PRAGMA does not accept bound parameters; version is an int we control.
	if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d", version)); err != nil {
		return err
	}

	return tx.Commit()
}

func schemaVersion(ctx context.Context, db *sql.DB) (int, error) {
	var v int
	if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&v); err != nil {
		return 0, fmt.Errorf("read schema version: %w", err)
	}
	return v, nil
}
