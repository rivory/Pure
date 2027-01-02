package dump

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"pureSQL/internal/apperr"
)

// Tool is a pg_dump on this computer.
type Tool struct {
	Path string `json:"path"`
	// Version is as the program writes it, "17.2".
	Version string `json:"version"`
	Major   int    `json:"major"`
}

// Tools says which pg_dump can dump a server.
type Tools struct {
	// Server is the version of the server, "17.2".
	Server string `json:"server"`
	// Needed is the first version of pg_dump that can do it: an older one than
	// the server refuses. SystemRoots: it is the check of the certificate that
	// asks for that version, and not the server.
	Needed      int  `json:"needed"`
	SystemRoots bool `json:"systemRoots"`
	// Tool is the one to use, nil when none is new enough.
	Tool *Tool `json:"tool"`
	// SafeFrom is "" when Tool can write SQL. Else it lacks security fixes, which
	// this version has (see firstSafe), and it can only write an archive.
	SafeFrom string `json:"safeFrom"`
	// Found are all those on this computer, the newest first.
	Found []Tool `json:"found"`
	// Install is the command that installs the one that is missing, for Needed or
	// for SafeFrom, and "" when there is none to give.
	Install string `json:"install"`
}

// versionTimeout is for a program that is not pg_dump and does not end. It is
// long because macOS checks a program the first time it runs, which takes seconds
// on a busy computer. A variable for the tests, which run many new ones.
var versionTimeout = 20 * time.Second

// An app opened from the Finder or a menu has a short PATH, so the usual places
// are searched too.
var places = map[string][]string{
	"darwin": {
		"/opt/homebrew/bin", "/opt/homebrew/opt/libpq/bin", "/opt/homebrew/opt/postgresql@*/bin",
		"/usr/local/bin", "/usr/local/opt/libpq/bin", "/usr/local/opt/postgresql@*/bin",
		"/Applications/Postgres.app/Contents/Versions/*/bin", "~/Applications/Postgres.app/Contents/Versions/*/bin",
		"/Library/PostgreSQL/*/bin", "/opt/local/lib/postgresql*/bin",
	},
	"linux": {
		"/usr/bin", "/usr/local/bin", "/usr/local/pgsql/bin",
		"/usr/lib/postgresql/*/bin", "/usr/pgsql-*/bin", "/opt/PostgreSQL/*/bin",
		"/home/linuxbrew/.linuxbrew/opt/libpq/bin", "/home/linuxbrew/.linuxbrew/opt/postgresql@*/bin",
	},
	"windows": {`${ProgramFiles}\PostgreSQL\*\bin`, `${ProgramFiles(x86)}\PostgreSQL\*\bin`},
}

// program is the name of a program as it is on disk.
func program(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}

// search lists the files that can be a pg_dump, each once: the chosen one, if
// any, then those in the PATH and in the usual places.
func search(chosen string) []string {
	dirs := filepath.SplitList(os.Getenv("PATH"))
	home, _ := os.UserHomeDir()
	for _, place := range places[runtime.GOOS] {
		if rest, ok := strings.CutPrefix(place, "~"); ok {
			if home == "" {
				continue
			}
			place = home + rest
		}
		found, _ := filepath.Glob(os.Expand(place, os.Getenv))
		dirs = append(dirs, found...)
	}

	var paths []string
	seen := map[string]bool{}
	add := func(path string) {
		// The same program often has several links. The link is what is run: on
		// Debian the program behind it looks at the name it was called by.
		target, err := filepath.EvalSymlinks(path)
		if err != nil || seen[target] {
			return
		}
		seen[target] = true
		paths = append(paths, path)
	}
	if chosen != "" {
		add(chosen)
	}
	for _, dir := range dirs {
		// A relative entry of PATH means nothing in an app.
		if filepath.IsAbs(dir) {
			add(filepath.Join(dir, program("pg_dump")))
		}
	}
	return paths
}

// A pg_dump writes "pg_dump (PostgreSQL) 14.16 (Homebrew)", and psql the same with
// its name.
var versionLine = regexp.MustCompile(`^(\w+) \([^)]*\) ((\d+)\S*)`)

var errAnother = errors.New("another program")

// Inspect asks the program at path for its version. A program that is not
// pg_dump is a VALIDATION error.
func Inspect(ctx context.Context, path string) (Tool, error) { return inspect(ctx, "pg_dump", path) }

func inspect(ctx context.Context, name, path string) (Tool, error) {
	ctx, cancel := context.WithTimeout(ctx, versionTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "--version")
	cmd.WaitDelay = time.Second
	hideWindow(cmd)
	out, err := cmd.Output()
	if ctx.Err() != nil {
		return Tool{}, apperr.New(apperr.CodeValidation, fmt.Sprintf("%s did not say its version in time. Try again.", path))
	}
	m := versionLine.FindStringSubmatch(string(out))
	if err == nil && (m == nil || m[1] != name) {
		err = errAnother
	}
	if err != nil {
		return Tool{}, apperr.New(apperr.CodeValidation, fmt.Sprintf("%s is not a %s that works here.", path, name))
	}
	major, _ := strconv.Atoi(m[3])

	return Tool{Path: path, Version: m[2], Major: major}, nil
}

// inspectAll returns the programs that are a pg_dump, the newest first.
func inspectAll(ctx context.Context, paths []string) []Tool {
	found := make([]Tool, len(paths))
	var all sync.WaitGroup
	for i, path := range paths {
		all.Go(func() { found[i], _ = Inspect(ctx, path) })
	}
	all.Wait()

	tools := slices.DeleteFunc(found, func(t Tool) bool { return t.Path == "" })
	slices.SortStableFunc(tools, func(a, b Tool) int {
		return cmp.Or(cmp.Compare(b.Major, a.Major), cmp.Compare(b.minor(), a.minor()))
	})
	return tools
}

// pick chooses among tools, the newest first, that are new enough. Those with the
// security fixes come before those without. Then it takes the one the user chose,
// else one of the same version as the server, whose files that server reads best,
// else the first version after it.
func pick(tools []Tool, chosen string, server, needed int) *Tool {
	anySafe := slices.ContainsFunc(tools, func(t Tool) bool { return t.Major >= needed && t.safe() })
	var best *Tool
	for i := range tools {
		t := &tools[i]
		switch {
		case t.Major < needed, anySafe && !t.safe():
		case chosen != "" && t.Path == chosen:
			return t
		case best == nil, t.Major >= server && t.Major < best.Major:
			best = t
		}
	}
	return best
}

// installCommand is how to get a pg_dump of version needed.
func installCommand(goos string, debian bool, needed int, found []Tool) string {
	switch {
	case goos == "darwin":
		// The newest one, which dumps every older server too. It is a small
		// package, and does not install a server.
		if slices.ContainsFunc(found, func(t Tool) bool { return strings.Contains(t.Path, "/opt/libpq/") }) {
			return "brew upgrade libpq"
		}
		return "brew install libpq"
	case goos == "linux" && debian:
		return fmt.Sprintf("sudo apt install postgresql-client-%d", needed)
	}
	return ""
}

func isDebian() bool {
	_, err := os.Stat("/etc/debian_version")
	return err == nil
}
