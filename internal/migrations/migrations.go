// Package migrations holds the SQL migrations of pureSQL's own SQLite
// database, as numbered files (0001_name.sql, 0002_name.sql, ...) embedded in
// the binary.
//
// To change the schema, add the next numbered file. Never edit or renumber a
// file that has shipped. Each file runs in one transaction, so it can hold
// several statements.
package migrations

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"regexp"
	"strconv"
	"strings"
)

//go:embed *.sql
var files embed.FS

var name = regexp.MustCompile(`^(\d{4})_[a-z0-9_]+\.sql$`)

// Steps returns the embedded migrations in order. It panics if the files are
// misnamed or misnumbered, which is a mistake in the source and is also caught
// by this package's tests.
func Steps() []string {
	steps, err := Load(files)
	if err != nil {
		panic(err)
	}
	return steps
}

// Load reads the *.sql files at the root of fsys in numeric order and checks
// that they are numbered 0001, 0002, ... with no gap or duplicate.
func Load(fsys fs.FS) ([]string, error) {
	entries, err := fs.ReadDir(fsys, ".")
	if err != nil {
		return nil, fmt.Errorf("read migrations: %w", err)
	}

	var steps []string
	for _, e := range entries { // ReadDir sorts by file name, which is numeric order
		if e.IsDir() {
			continue
		}
		m := name.FindStringSubmatch(e.Name())
		if m == nil {
			return nil, fmt.Errorf("migration %q: name must look like 0001_name.sql", e.Name())
		}
		n, _ := strconv.Atoi(m[1])
		if n != len(steps)+1 {
			return nil, fmt.Errorf("migration %q: expected number %04d (numbers must start at 0001 and have no gap or duplicate)", e.Name(), len(steps)+1)
		}
		body, err := fs.ReadFile(fsys, e.Name())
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
