// Package store persists pureSQL's own data (connections, settings, query
// history, saved queries) in a local SQLite database. Passwords are never
// stored here, see package secrets.
package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite" // pure Go driver, registers "sqlite"
)

// Connection is a saved database server. It deliberately has no password.
type Connection struct {
	ID       string // UUID
	Name     string
	Type     string
	Host     string
	Port     int
	Username string
	Database string // empty means the default database
	SSLMode  string // empty means automatic
	// SSLRootCert is a PEM root certificate for the verify ssl modes. Empty
	// means the system roots.
	SSLRootCert string
	// SavePassword says that the password is in the keychain. When false it
	// lasts for the session only.
	SavePassword bool
	ReadOnly     bool
	Production   bool
	// StatementTimeout is in seconds, 0 for none.
	StatementTimeout int
	SSH              SSH
	CreatedAt        time.Time
	UpdatedAt        time.Time
}

// SSH is the server a connection goes through. It has no secret either.
type SSH struct {
	Enabled bool
	Host    string
	Port    int
	User    string
	Auth    string // agent, key or password
	KeyPath string
}

// Store is a handle to the application database. It is safe for concurrent
// use.
type Store struct {
	db *sql.DB
}

// Open opens (creating it if needed) the database at path and migrates it to
// the latest schema. It returns ErrSchemaTooNew if the database comes from a
// newer version of the application.
func Open(path string) (*Store, error) {
	db, err := sql.Open("sqlite", dsn(path))
	if err != nil {
		return nil, err
	}

	if err := migrate(context.Background(), db, migrations); err != nil {
		db.Close()
		return nil, err
	}

	return &Store{db: db}, nil
}

// dsn builds a SQLite URI with the pragmas applied to every pooled connection.
func dsn(path string) string {
	p := filepath.ToSlash(path)
	if !strings.HasPrefix(p, "/") {
		p = "/" + p // Windows drive paths: file:///C:/...
	}
	u := url.URL{Scheme: "file", Path: p}
	// Built by hand: url.Values would escape the parentheses.
	u.RawQuery = "_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"
	return u.String()
}

// Close releases the database.
func (s *Store) Close() error {
	return s.db.Close()
}

// ListConnections returns all connections in the order they were first saved.
func (s *Store) ListConnections(ctx context.Context) ([]Connection, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, name, type, host, port, username, database, ssl_mode, ssl_root_cert, save_password, read_only, statement_timeout, production, ssh_enabled, ssh_host, ssh_port, ssh_user, ssh_auth, ssh_key_path, created_at, updated_at
		FROM connections ORDER BY seq`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []Connection
	for rows.Next() {
		var (
			c                  Connection
			createdAt, updated string
		)
		if err := rows.Scan(&c.ID, &c.Name, &c.Type, &c.Host, &c.Port, &c.Username, &c.Database, &c.SSLMode, &c.SSLRootCert, &c.SavePassword, &c.ReadOnly, &c.StatementTimeout, &c.Production, &c.SSH.Enabled, &c.SSH.Host, &c.SSH.Port, &c.SSH.User, &c.SSH.Auth, &c.SSH.KeyPath, &createdAt, &updated); err != nil {
			return nil, err
		}
		if c.CreatedAt, err = parseTime(createdAt); err != nil {
			return nil, err
		}
		if c.UpdatedAt, err = parseTime(updated); err != nil {
			return nil, err
		}
		out = append(out, c)
	}

	return out, rows.Err()
}

// SaveConnection inserts the connection, or updates the existing one with the
// same ID. An update keeps the connection's position (seq) and CreatedAt; a new
// connection goes last. UpdatedAt is always set to the current time, and
// CreatedAt defaults to it when zero.
func (s *Store) SaveConnection(ctx context.Context, c Connection) error {
	return upsertConnection(ctx, s.db, c, time.Now())
}

// DeleteConnection removes the connection. Its history and saved queries are
// kept, detached from it. Deleting a missing connection is not an error.
func (s *Store) DeleteConnection(ctx context.Context, id string) error {
	_, err := s.db.ExecContext(ctx, "DELETE FROM connections WHERE id = ?", id)
	return err
}

type execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func upsertConnection(ctx context.Context, ex execer, c Connection, now time.Time) error {
	if c.ID == "" {
		return errors.New("connection id is empty")
	}
	if c.CreatedAt.IsZero() {
		c.CreatedAt = now
	}

	_, err := ex.ExecContext(ctx, `
		INSERT INTO connections (id, seq, name, type, host, port, username, database, ssl_mode, ssl_root_cert, save_password, read_only, statement_timeout, production, ssh_enabled, ssh_host, ssh_port, ssh_user, ssh_auth, ssh_key_path, created_at, updated_at)
		VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM connections), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			name = excluded.name,
			type = excluded.type,
			host = excluded.host,
			port = excluded.port,
			username = excluded.username,
			database = excluded.database,
			ssl_mode = excluded.ssl_mode,
			ssl_root_cert = excluded.ssl_root_cert,
			save_password = excluded.save_password,
			read_only = excluded.read_only,
			statement_timeout = excluded.statement_timeout,
			production = excluded.production,
			ssh_enabled = excluded.ssh_enabled,
			ssh_host = excluded.ssh_host,
			ssh_port = excluded.ssh_port,
			ssh_user = excluded.ssh_user,
			ssh_auth = excluded.ssh_auth,
			ssh_key_path = excluded.ssh_key_path,
			updated_at = excluded.updated_at`,
		c.ID, c.Name, c.Type, c.Host, c.Port, c.Username, c.Database, c.SSLMode, c.SSLRootCert, c.SavePassword, c.ReadOnly, c.StatementTimeout, c.Production, c.SSH.Enabled, c.SSH.Host, c.SSH.Port, c.SSH.User, c.SSH.Auth, c.SSH.KeyPath, formatTime(c.CreatedAt), formatTime(now))
	if err != nil {
		return fmt.Errorf("save connection %s: %w", c.ID, err)
	}

	return nil
}

func formatTime(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

func parseTime(s string) (time.Time, error) { return time.Parse(time.RFC3339Nano, s) }
