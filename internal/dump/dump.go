// Package dump writes a database to a file with pg_dump, the program of
// PostgreSQL, which has to be on the computer.
package dump

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/atomicfile"
	"pureSQL/internal/conn"
	"pureSQL/internal/model"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Connections is what a dump needs of the saved connections (conn.Service).
type Connections interface {
	Resolve(ctx context.Context, id string) (model.Connection, error)
	WithPool(ctx context.Context, conn model.Connection, database string, fn func(*pgxpool.Pool) error) error
	WithExternal(ctx context.Context, conn model.Connection, database string, fn func(env []string) error) error
}

// Service makes the dumps.
type Service struct {
	conns Connections
	// search lists where a pg_dump can be, with the chosen one first. A field for
	// the tests.
	search func(chosen string) []string
}

// New returns a service for these connections.
func New(conns Connections) *Service { return &Service{conns: conns, search: search} }

// Progress is how far a dump is. There is no total: pg_dump does not know it.
type Progress struct {
	// Table is the one whose rows are being written, "" before the first, while
	// the structure is read. Tables is how many were begun.
	Table  string `json:"table"`
	Tables int    `json:"tables"`
	Bytes  int64  `json:"bytes"`
	// Warnings is what pg_dump warned about, in its own words.
	Warnings string `json:"warnings"`
}

const (
	reportEvery = 200 * time.Millisecond
	// stopPatience is how long a pg_dump that was told to stop may take.
	stopPatience = 3 * time.Second
)

// Tools finds the pg_dump for a database, chosen first (the path of one the user
// picked, or ""). It asks the server for its version.
func (s *Service) Tools(ctx context.Context, connUUID, database, chosen string) (*Tools, error) {
	c, err := s.conns.Resolve(ctx, connUUID)
	if err != nil {
		return nil, err
	}
	var tools *Tools
	err = s.conns.WithPool(ctx, c, model.EffectiveDatabase(orOwn(database, c)), func(pool *pgxpool.Pool) error {
		tools, err = s.tools(ctx, pool, c, chosen)
		return err
	})
	return tools, err
}

func orOwn(database string, c model.Connection) string {
	if database == "" {
		return c.Database
	}
	return database
}

func (s *Service) tools(ctx context.Context, pool *pgxpool.Pool, c model.Connection, chosen string) (*Tools, error) {
	needed, err := conn.LibpqNeeded(c)
	if err != nil {
		return nil, err
	}
	var version string
	var number int
	if err := pool.QueryRow(ctx, `SELECT current_setting('server_version'), current_setting('server_version_num')::int`).Scan(&version, &number); err != nil {
		return nil, err
	}
	version, _, _ = strings.Cut(version, " ") // "17.2 (Debian 17.2-1)"
	server := number / 10_000

	t := &Tools{Server: version, Needed: max(server, needed), SystemRoots: needed > server, Found: inspectAll(ctx, s.search(chosen))}
	t.Tool = pick(t.Found, chosen, server, t.Needed)
	switch {
	case t.Tool == nil:
		t.Install = installCommand(runtime.GOOS, isDebian(), t.Needed, t.Found)
	case !t.Tool.safe():
		t.SafeFrom = t.Tool.safeFrom()
		t.Install = installCommand(runtime.GOOS, isDebian(), max(t.Tool.Major, oldestSafe), t.Found)
	}
	return t, ctx.Err()
}

// Job is a dump that is ready to run.
type Job struct {
	tool     Tool
	restorer string
	database string
	spec     Spec
	conn     model.Connection
	svc      *Service
	args     []string
}

// Database is the name of the database to dump.
func (j *Job) Database() string { return j.database }

// Prepare checks all that can be before the user is asked for a file.
func (s *Service) Prepare(ctx context.Context, spec Spec, chosen string) (*Job, error) {
	if err := spec.validate(); err != nil {
		return nil, err
	}
	c, err := s.conns.Resolve(ctx, spec.ConnUUID)
	if err != nil {
		return nil, err
	}
	job := &Job{database: model.EffectiveDatabase(orOwn(spec.Database, c)), conn: c, svc: s}

	err = s.conns.WithPool(ctx, c, job.database, func(pool *pgxpool.Pool) error {
		tools, err := s.tools(ctx, pool, c, chosen)
		if err != nil {
			return err
		}
		if tools.Tool == nil {
			return invalid("This needs pg_dump %d or newer.", tools.Needed)
		}
		if spec.Format == FormatPlain && tools.SafeFrom != "" {
			return invalid("SQL needs pg_dump %s or newer, and this one is %s. Update it, or make an archive.", tools.SafeFrom, tools.Tool.Version)
		}
		job.tool = *tools.Tool
		job.restorer = restorer(ctx, job.tool, spec.Format)
		if spec.Scope == ScopeTables {
			spec.Tables, err = withPartitions(ctx, pool, spec.Tables)
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	job.spec = spec
	job.args, err = spec.args()

	return job, err
}

// withPartitions adds the partitions of the tables: pg_dump takes a partitioned
// table without them, and so without its rows. (--table-and-children does it, but
// only since version 16.)
func withPartitions(ctx context.Context, pool *pgxpool.Pool, tables []Table) ([]Table, error) {
	schemas, names := make([]string, len(tables)), make([]string, len(tables))
	seen := make(map[Table]bool, len(tables))
	for i, t := range tables {
		schemas[i], names[i] = t.Schema, t.Name
		seen[t] = true
	}
	rows, err := pool.Query(ctx, `
		WITH RECURSIVE part AS (
			SELECT i.inhrelid AS oid
			FROM unnest($1::text[], $2::text[]) AS chosen (schema, name)
			JOIN pg_namespace n ON n.nspname = chosen.schema
			JOIN pg_class p ON p.relnamespace = n.oid AND p.relname = chosen.name AND p.relkind = 'p'
			JOIN pg_inherits i ON i.inhparent = p.oid
			UNION
			SELECT i.inhrelid FROM part JOIN pg_inherits i ON i.inhparent = part.oid
		)
		SELECT n.nspname, c.relname
		FROM part JOIN pg_class c ON c.oid = part.oid JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relispartition
		ORDER BY 1, 2`, schemas, names)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	all := tables[:len(tables):len(tables)]
	for rows.Next() {
		var t Table
		if err := rows.Scan(&t.Schema, &t.Name); err != nil {
			return nil, err
		}
		if !seen[t] {
			seen[t] = true
			all = append(all, t)
		}
	}
	return all, rows.Err()
}

// RestoreCommand is the command that reads the file at path back into a
// database, whose name the user has to put in. It is "" when none is safe to give:
// there is no psql with the security fixes, or a shell could run part of the path.
func (j *Job) RestoreCommand(path string) string {
	return restoreCommand(runtime.GOOS, j.restorer, j.spec.Format, path)
}

// Run writes the dump to the file at path, which it replaces only once all of it
// is written: a failed or cancelled dump leaves nothing behind. Only the user can
// read the file. report is called a few times a second, and once at the end. An
// error of pg_dump has its own words in the detail.
func (j *Job) Run(ctx context.Context, path string, report func(Progress)) error {
	err := j.svc.conns.WithExternal(ctx, j.conn, j.database, func(env []string) error {
		return atomicfile.Replace(path, 0o600, func(f *os.File) error { return j.write(ctx, env, f, report) })
	})
	if err != nil && ctx.Err() != nil {
		// Whatever the cancel broke first.
		return apperr.New(apperr.CodeCancelled, "The dump was cancelled.")
	}
	return err
}

func (j *Job) write(ctx context.Context, env []string, f *os.File, report func(Progress)) error {
	out := &output{}
	cmd := exec.CommandContext(ctx, j.tool.Path, j.args...)
	cmd.Env = env
	// The file itself and not a pipe: pg_dump goes back in an archive to write
	// where each table starts, which makes restoring a part of it fast.
	cmd.Stdout = f
	cmd.Stderr = out
	cmd.WaitDelay = stopPatience
	hideWindow(cmd)
	stopGently(cmd)

	now := func() Progress {
		p := Progress{}
		p.Table, p.Tables = out.at()
		if info, err := f.Stat(); err == nil {
			p.Bytes = info.Size()
		}
		return p
	}
	if err := cmd.Start(); err != nil {
		return apperr.New(apperr.CodeInternal, fmt.Sprintf("pg_dump could not be started: %v.", err))
	}
	ended := make(chan error, 1)
	go func() { ended <- cmd.Wait() }()
	tick := time.NewTicker(reportEvery)
	defer tick.Stop()
	for {
		select {
		case <-tick.C:
			report(now())
		case err := <-ended:
			if err == nil {
				err = ctx.Err()
			}
			if err != nil {
				e := apperr.New(apperr.CodeInternal, fmt.Sprintf("pg_dump stopped with an error (%v).", err))
				e.Detail = out.reason()
				return e
			}
			last := now()
			last.Warnings = out.warned()
			report(last)
			return nil
		}
	}
}
