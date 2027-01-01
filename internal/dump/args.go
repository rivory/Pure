package dump

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"pureSQL/internal/apperr"
)

// What a dump holds.
const (
	ScopeDatabase = "database"
	ScopeSchemas  = "schemas"
	ScopeTables   = "tables"

	ContentAll    = "all"
	ContentSchema = "schema"
	ContentData   = "data"

	// FormatPlain is SQL text, for psql. FormatCustom is the compressed archive
	// of pg_restore.
	FormatPlain  = "plain"
	FormatCustom = "custom"
)

// Table names a table.
type Table struct {
	Schema string `json:"schema"`
	Name   string `json:"name"`
}

// Spec is what to dump, and how.
type Spec struct {
	ConnUUID string `json:"connUuid"`
	// Database is the database to dump, "" for the connection's own.
	Database string `json:"database"`
	Scope    string `json:"scope"`
	// Schemas are for ScopeSchemas, and Tables for ScopeTables. The partitions
	// of a table come with it.
	Schemas []string `json:"schemas"`
	Tables  []Table  `json:"tables"`
	Content string   `json:"content"`
	Format  string   `json:"format"`
}

func invalid(format string, args ...any) error {
	return apperr.New(apperr.CodeValidation, fmt.Sprintf(format, args...))
}

func (s Spec) validate() error {
	switch s.Scope {
	case ScopeDatabase:
	case ScopeSchemas:
		if len(s.Schemas) == 0 {
			return invalid("Choose at least one schema.")
		}
	case ScopeTables:
		if len(s.Tables) == 0 {
			return invalid("Choose at least one table.")
		}
	default:
		return invalid("unknown scope %q", s.Scope)
	}
	switch s.Content {
	case ContentAll, ContentSchema, ContentData:
	default:
		return invalid("unknown content %q", s.Content)
	}
	switch s.Format {
	case FormatPlain, FormatCustom:
	default:
		return invalid("unknown format %q", s.Format)
	}
	return nil
}

// maxArgs bounds the length of the arguments, below what the systems allow:
// 32 KB on Windows, 1 MB on macOS.
func maxArgs() int {
	if runtime.GOOS == "windows" {
		return 30_000
	}
	return 500_000
}

// args are the arguments of pg_dump. The connection is not among them: it is in
// the environment (see conn.WithExternal).
func (s Spec) args() ([]string, error) {
	args := []string{
		"--verbose", // for the progress
		"--no-password",
		"--format=" + s.Format,
	}
	switch s.Content {
	case ContentSchema:
		args = append(args, "--schema-only")
	case ContentData:
		args = append(args, "--data-only")
	}
	if s.Scope != ScopeDatabase {
		// A name that is gone is an error, and not a file without it.
		args = append(args, "--strict-names")
	}
	switch s.Scope {
	case ScopeSchemas:
		for _, name := range s.Schemas {
			args = append(args, "--schema="+pattern(name))
		}
	case ScopeTables:
		for _, t := range s.Tables {
			args = append(args, "--table="+pattern(t.Schema)+"."+pattern(t.Name))
		}
	}

	size := 0
	for _, a := range args {
		size += len(a) + 9 // the end of the text, and its address
	}
	if size > maxArgs() {
		return nil, invalid("That is too many names for one dump. Choose whole schemas instead.")
	}
	return args, nil
}

// pattern writes a name so that pg_dump finds that name only: between double
// quotes the case counts, and * ? . have no meaning.
func pattern(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}

// newDatabase stands in the command for the name the user has to give.
const newDatabase = "new_database"

// restoreCommand is the command that reads the file at path back.
func restoreCommand(tool Tool, format, path string) string {
	name, rest := "psql", "--no-psqlrc --dbname="+newDatabase+" --file="+shellWord(path)
	if format == FormatCustom {
		name, rest = "pg_restore", "--dbname="+newDatabase+" "+shellWord(path)
	}
	// The one that came with pg_dump: an older one may not read the file, and it
	// may not be in the PATH.
	if beside := filepath.Join(filepath.Dir(tool.Path), program(name)); isFile(beside) {
		name = beside
	}
	return shellWord(name) + " " + rest
}

func isFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

// shellWord quotes what the shell of the system would not read as one word.
func shellWord(s string) string {
	plain := func(r rune) bool {
		return r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || strings.ContainsRune("-_=./:@+,", r)
	}
	if runtime.GOOS == "windows" {
		if strings.ContainsFunc(s, func(r rune) bool { return !plain(r) && r != '\\' }) {
			return `"` + s + `"` // a file name has no double quote there
		}
		return s
	}
	if strings.ContainsFunc(s, func(r rune) bool { return !plain(r) }) {
		return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
	}
	return s
}
