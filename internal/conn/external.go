package conn

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"pureSQL/internal/model"
	"pureSQL/internal/sshtunnel"
)

// A program of PostgreSQL (pg_dump) connects with libpq and not with our driver.
// It gets the connection in its environment and the password in a private file:
// everyone on the computer can read the arguments of a program.

// SystemRootsLibpq is the first version of libpq that can trust the certificates
// of the system.
const SystemRootsLibpq = 16

// LibpqNeeded is the first version of libpq that can make this connection, 0 for
// any. It is an error when none can.
func LibpqNeeded(conn model.Connection) (int, error) {
	mode, err := model.ResolveSSLMode(conn.SSLMode, conn.Host)
	if err != nil {
		return 0, err
	}
	if strings.TrimSpace(conn.SSLRootCert) != "" {
		return 0, nil
	}
	switch mode {
	case model.SSLVerifyCA:
		return 0, &model.ValidationError{Msg: "PostgreSQL's own programs need a root certificate for the SSL mode verify-ca. Add one to the connection, or use verify-full."}
	case model.SSLVerifyFull:
		return SystemRootsLibpq, nil
	}
	return 0, nil
}

// WithExternal calls fn with the environment a libpq program needs to connect to
// a database of conn, with its secrets. What it names (files, and the way into
// the SSH tunnel) is there until fn returns. The environment is complete: give
// the program nothing else.
func (c *Service) WithExternal(ctx context.Context, conn model.Connection, database string, fn func(env []string) error) (err error) {
	if err := c.ready(); err != nil {
		return err
	}
	if _, err := LibpqNeeded(conn); err != nil {
		return err
	}
	mode, err := model.ResolveSSLMode(conn.SSLMode, conn.Host)
	if err != nil {
		return err
	}

	dir, err := os.MkdirTemp("", "pureSQL-") // 0700
	if err != nil {
		return fmt.Errorf("create a temporary folder: %w", err)
	}
	defer func() {
		if err := os.RemoveAll(dir); err != nil {
			slog.Error("a temporary folder with a password could not be removed", "dir", dir, "err", err)
		}
	}()
	file := func(name, content string) (string, error) {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			return "", fmt.Errorf("write a temporary file: %w", err)
		}
		return path, nil
	}

	port := conn.Port
	env := append(baseEnv(),
		"PGHOST="+strings.Trim(conn.Host, "[]"),
		"PGUSER="+conn.Username,
		"PGDATABASE="+model.EffectiveDatabase(database),
		"PGSSLMODE="+mode,
		// Our driver does not use it either, and looking for a ticket can be slow.
		"PGGSSENCMODE=disable",
		"PGCONNECT_TIMEOUT="+strconv.Itoa(int(connectTimeoutOf(conn).Seconds())),
	)
	// Without a password libpq looks in ~/.pgpass, as our driver does.
	if conn.Password != "" {
		if strings.ContainsAny(conn.Password, "\r\n") {
			return &model.ValidationError{Msg: "PostgreSQL's own programs cannot use a password with a line break."}
		}
		escaped := strings.NewReplacer(`\`, `\\`, `:`, `\:`).Replace(conn.Password)
		path, err := file("pgpass", "*:*:*:*:"+escaped+"\n")
		if err != nil {
			return err
		}
		env = append(env, "PGPASSFILE="+path)
	}
	if mode == model.SSLVerifyCA || mode == model.SSLVerifyFull {
		roots := "system"
		if strings.TrimSpace(conn.SSLRootCert) != "" {
			if roots, err = file("root.crt", conn.SSLRootCert); err != nil {
				return err
			}
		}
		env = append(env, "PGSSLROOTCERT="+roots)
	}

	if tunnel := c.tunnel(conn); tunnel != nil {
		door, openErr := openDoor(ctx, tunnel, conn)
		if openErr != nil {
			c.forgetTunnel(conn)
			return openErr
		}
		defer func() {
			// The program only saw its connection close.
			if failed := door.close(); err != nil && failed != nil && ctx.Err() == nil {
				err = failed
			}
		}()
		port = door.port()
		// libpq dials this address, and still checks the certificate for PGHOST.
		env = append(env, "PGHOSTADDR=127.0.0.1")
	}

	return fn(append(env, "PGPORT="+strconv.Itoa(port)))
}

// baseEnv is what a program needs of our own environment. The PG variables of
// the user are not there: they could send it to another server.
func baseEnv() []string {
	// In English, so that the messages can be read by the code.
	env := []string{"LC_ALL=C"}
	for _, name := range []string{
		// HOME and APPDATA: libpq looks there for a client certificate, as our
		// driver does. PATH: pg_dump can be a script.
		"HOME", "PATH", "TMPDIR", "USER",
		"APPDATA", "USERPROFILE", "SYSTEMROOT", "SYSTEMDRIVE", "TEMP", "TMP", "PATHEXT", "COMSPEC",
	} {
		if v, ok := os.LookupEnv(name); ok {
			env = append(env, name+"="+v)
		}
	}
	return env
}

// door is a port of this computer that leads to the database through an SSH
// tunnel. Any program here could use it while it is open, and would then need the
// password of the database. So it is open only as long as the program runs.
type door struct {
	listener net.Listener
	stop     context.CancelFunc
	running  sync.WaitGroup

	mu     sync.Mutex // guards the fields below
	failed error      // the first time the tunnel could not reach the database
	conns  map[net.Conn]struct{}
	closed bool
}

func openDoor(ctx context.Context, tunnel *sshtunnel.Dialer, conn model.Connection) (*door, error) {
	timeout := connectTimeoutOf(conn)
	connectCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	if err := connectTunnel(connectCtx, tunnel); err != nil {
		return nil, err
	}

	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("open a local port for the SSH tunnel: %w", err)
	}
	// Not the context of the caller: a program that is told to stop makes one more
	// connection, to stop its query on the server.
	dialCtx, stop := context.WithCancel(context.WithoutCancel(ctx))
	d := &door{listener: listener, stop: stop, conns: map[net.Conn]struct{}{}}
	address := net.JoinHostPort(strings.Trim(conn.Host, "[]"), strconv.Itoa(conn.Port))

	d.running.Go(func() {
		for {
			near, err := listener.Accept()
			if err != nil {
				return
			}
			d.running.Go(func() {
				if !d.track(near) {
					return
				}
				defer d.drop(near)
				ctx, cancel := context.WithTimeout(dialCtx, timeout)
				far, err := tunnel.DialContext(ctx, "tcp", address)
				cancel()
				if err != nil {
					d.fail(err)
					return
				}
				if !d.track(far) {
					return
				}
				defer d.drop(far)
				d.running.Go(func() {
					_, _ = io.Copy(far, near)
					far.Close()
				})
				_, _ = io.Copy(near, far)
			})
		}
	})

	return d, nil
}

func (d *door) port() int { return d.listener.Addr().(*net.TCPAddr).Port }

// track keeps a connection to close it with the door. It closes one that comes
// too late, and returns false.
func (d *door) track(c net.Conn) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.closed {
		c.Close()
		return false
	}
	d.conns[c] = struct{}{}
	return true
}

func (d *door) drop(c net.Conn) {
	c.Close()
	d.mu.Lock()
	defer d.mu.Unlock()
	delete(d.conns, c)
}

func (d *door) fail(err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.failed == nil && !errors.Is(err, context.Canceled) {
		d.failed = err
	}
}

// close closes the port and what goes through it, and returns why the tunnel
// failed, if it did.
func (d *door) close() error {
	d.stop()
	d.listener.Close()
	d.mu.Lock()
	d.closed = true
	for c := range d.conns {
		c.Close()
	}
	d.mu.Unlock()
	d.running.Wait()

	return d.failed
}
