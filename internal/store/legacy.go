package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/google/uuid"

	"pureSQL/internal/secrets"
)

// legacyConnection is one entry of the old connection.json, which held
// passwords in clear text.
type legacyConnection struct {
	UUID     string `json:"uuid"`
	Name     string `json:"name"`
	Type     string `json:"type"`
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Username string `json:"username"`
	Password string `json:"password"`
}

// ImportLegacyJSON moves the connections of an old connection.json into the
// database and their passwords into sec. It returns the number of connections
// imported.
//
// If path does not exist it does nothing. Otherwise the file is first copied to
// backupPath (mode 0600); the rows are then written in a single transaction and
// the passwords stored in sec before it commits; only after the commit are the
// original and then the backup removed. On any error both files are left in
// place and the database is unchanged, so the import can simply be retried:
// rows are upserted by UUID and secrets overwritten. Secrets stored before a
// failure are not removed. Passwords are never logged or put in errors.
func (s *Store) ImportLegacyJSON(ctx context.Context, path, backupPath string, sec secrets.Store) (int, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, fmt.Errorf("read legacy connections: %w", err)
	}
	if path == backupPath {
		return 0, errors.New("legacy backup path must differ from the legacy file")
	}

	legacy, err := parseLegacy(data)
	if err != nil {
		return 0, err
	}

	if err := writeBackup(backupPath, data); err != nil {
		return 0, err
	}

	if err := s.importConnections(ctx, legacy, sec); err != nil {
		return 0, err
	}

	if err := os.Remove(path); err != nil {
		return 0, fmt.Errorf("remove legacy connections after import: %w", err)
	}
	if err := os.Remove(backupPath); err != nil {
		return 0, fmt.Errorf("remove legacy backup after import: %w", err)
	}

	return len(legacy), nil
}

type importedConnection struct {
	Connection
	password string
}

func parseLegacy(data []byte) ([]importedConnection, error) {
	var raw []legacyConnection
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, fmt.Errorf("parse legacy connections: %w", err)
	}

	out := make([]importedConnection, 0, len(raw))
	for i, l := range raw {
		id := l.UUID
		if id == "" {
			id = uuid.NewString()
		} else {
			parsed, err := uuid.Parse(id)
			if err != nil {
				return nil, fmt.Errorf("legacy connection %d: invalid uuid: %w", i, err)
			}
			if parsed == uuid.Nil {
				parsed = uuid.New()
			}
			id = parsed.String()
		}

		out = append(out, importedConnection{
			Connection: Connection{
				ID:       id,
				Name:     l.Name,
				Type:     l.Type,
				Host:     l.Host,
				Port:     l.Port,
				Username: l.Username,
			},
			password: l.Password,
		})
	}

	return out, nil
}

func (s *Store) importConnections(ctx context.Context, conns []importedConnection, sec secrets.Store) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit

	now := time.Now()
	for _, c := range conns {
		if err := upsertConnection(ctx, tx, c.Connection, now); err != nil {
			return err
		}
		if c.password == "" {
			continue
		}
		if sec == nil {
			return errors.New("legacy connections have passwords but no secret store was given")
		}
		if err := sec.Set(c.ID, c.password); err != nil {
			return fmt.Errorf("store password of connection %s: %w", c.ID, err)
		}
	}

	return tx.Commit()
}

// writeBackup writes data to path with mode 0600 even if the file exists.
func writeBackup(path string, data []byte) error {
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return fmt.Errorf("write legacy backup: %w", err)
	}
	if err := os.Chmod(path, 0o600); err != nil {
		return fmt.Errorf("write legacy backup: %w", err)
	}
	return nil
}
