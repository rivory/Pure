package store

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"regexp"
	"strconv"
	"strings"
)

// ErrSchemaTooNew is returned by Open when the database was written by a newer
// version of the application than this binary.
var ErrSchemaTooNew = errors.New("database schema is newer than this version of pureSQL supports")

//go:embed migrations/*.sql
var migrationFiles embed.FS

// migrations are applied in order. They live in the migrations folder as
// NNNN_name.sql, numbered from 0001 without gaps. The schema version of a
// database is the number of migrations applied to it, stored in PRAGMA
// user_version. Never edit or renumber a file that has shipped: add the next
// one. Each file runs in one transaction, so it can hold several statements.
var migrations = mustLoadMigrations(migrationFiles)

var migrationName = regexp.MustCompile(`^(\d{4})_[a-z0-9_]+\.sql$`)

func mustLoadMigrations(fsys fs.FS) []string {
	steps, err := loadMigrations(fsys)
	if err != nil {
		panic(err)
	}
	return steps
}

// loadMigrations reads the *.sql files of the migrations folder in fsys, in
// numeric order, and checks that they are numbered 0001, 0002, ... with no gap
// or duplicate.
func loadMigrations(fsys fs.FS) ([]string, error) {
	entries, err := fs.ReadDir(fsys, "migrations")
	if err != nil {
		return nil, fmt.Errorf("read migrations: %w", err)
	}

	var steps []string
	for _, e := range entries { // ReadDir sorts by file name, which is numeric order
		if e.IsDir() {
			continue
		}
		m := migrationName.FindStringSubmatch(e.Name())
		if m == nil {
			return nil, fmt.Errorf("migration %q: name must look like 0001_name.sql", e.Name())
		}
		n, _ := strconv.Atoi(m[1])
		if n != len(steps)+1 {
			return nil, fmt.Errorf("migration %q: expected number %04d (numbers must start at 0001 and have no gap or duplicate)", e.Name(), len(steps)+1)
		}
		body, err := fs.ReadFile(fsys, "migrations/"+e.Name())
		if err != nil {
			return nil, fmt.Errorf("read migration %q: %w", e.Name(), err)
		}
		if strings.TrimSpace(string(body)) == "" {
			return nil, fmt.Errorf("migration %q is empty", e.Name())
		}
		steps = append(steps, string(body))
	}
	if len(steps) == 0 {
		return nil, errors.New("no migrations found")
	}

	return steps, nil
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
