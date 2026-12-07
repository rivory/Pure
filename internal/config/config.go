// Package config resolves where pureSQL keeps its files on disk.
package config

import (
	"fmt"
	"os"
	"path/filepath"
)

const appDir = "pureSQL"

// Paths are the files pureSQL owns.
type Paths struct {
	// Dir is the application directory.
	Dir string
	// DB is the SQLite database.
	DB string
	// LegacyBackup is where the legacy connection.json is copied while it is
	// being imported.
	LegacyBackup string
}

// In returns the paths inside dir. It touches neither the home directory nor
// the file system, which makes it suitable for tests.
func In(dir string) Paths {
	return Paths{
		Dir:          dir,
		DB:           filepath.Join(dir, "pureSQL.db"),
		LegacyBackup: filepath.Join(dir, "connection.json.bak"),
	}
}

// Default returns the paths inside the user's configuration directory and
// creates that directory (mode 0700) if needed.
func Default() (Paths, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return Paths{}, fmt.Errorf("locate user config dir: %w", err)
	}

	p := In(filepath.Join(base, appDir))
	if err := os.MkdirAll(p.Dir, 0o700); err != nil {
		return Paths{}, fmt.Errorf("create config dir: %w", err)
	}

	return p, nil
}
