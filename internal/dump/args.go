package dump

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"unicode"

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

// restorer finds the program that reads the files of tool back. It takes the one
// that came with pg_dump: an older one may not read the file, and it may not be in
// the PATH. It is "" when there is no psql with the security fixes there: another
// one could run what a hostile server put in the file.
func restorer(ctx context.Context, tool Tool, format string) string {
	dir := filepath.Dir(tool.Path)
	if format == FormatCustom {
		if beside := filepath.Join(dir, program("pg_restore")); isFile(beside) {
			return beside
		}
		return "pg_restore"
	}
	psql, err := inspect(ctx, "psql", filepath.Join(dir, program("psql")))
	if err != nil || !psql.safe() {
		return ""
	}
	return psql.Path
}

// restoreCommand is the command with which restorer reads the file at path back,
// for the shells of the system goos. It is "" when there is none that is safe to
// paste.
func restoreCommand(goos, restorer, format, path string) string {
	name, okName := shellWord(goos, restorer)
	file, okFile := shellWord(goos, path)
	switch {
	case restorer == "" || !okName || !okFile:
		return ""
	case format == FormatCustom:
		return name + " --dbname=" + newDatabase + " " + file
	}
	return name + " --no-psqlrc --dbname=" + newDatabase + " --file=" + file
}

func isFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

// shellWord writes s so that a shell reads it as one word and nothing else. It is
// false when that cannot be done.
func shellWord(goos, s string) (string, bool) {
	special := "-_=./:@+,"
	if goos == "windows" {
		special = `-_./:\`
	}
	plain := !strings.ContainsFunc(s, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || strings.ContainsRune(special, r))
	})
	switch {
	case plain:
		return s, true
	case goos != "windows":
		return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'", true
	}
	// The command can be pasted in cmd or in PowerShell, which have only the double
	// quotes in common. Inside them cmd replaces %x% and !x!, and PowerShell $x,
	// $(x) and what follows a backtick. To PowerShell the curly quotes are double
	// quotes too, which end the word.
	if strings.ContainsAny(s, "$`%!\"“”„") || strings.ContainsFunc(s, unicode.IsControl) {
		return "", false
	}
	return `"` + s + `"`, true
}
