package conn

import (
	"bytes"
	"errors"
	"io"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/model"
	"pureSQL/internal/pgtest/tlsfake"
)

// What a program of PostgreSQL is given (external.go). That libpq takes it is
// tested in internal/dump, with the real pg_dump.

// inTempDir makes the test see every temporary file, and returns their folder.
func inTempDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	for _, name := range []string{"TMPDIR", "TMP", "TEMP"} {
		t.Setenv(name, dir)
	}
	return dir
}

func envMap(env []string) map[string]string {
	m := map[string]string{}
	for _, e := range env {
		name, value, _ := strings.Cut(e, "=")
		m[name] = value
	}
	return m
}

func TestWithExternalGivesTheConnectionAndLeavesNothing(t *testing.T) {
	dir := inTempDir(t)
	// The user's own settings must not send the program to another server.
	t.Setenv("PGHOST", "elsewhere")
	t.Setenv("PGSERVICE", "elsewhere")
	t.Setenv("PGPASSWORD", "elsewhere")
	t.Setenv("PGOPTIONS", "-c search_path=x")

	const password = `p:a\ss'"$ é`
	root := tlsfake.OtherRootPEM(t)
	conn := model.Connection{Host: "[::1]", Port: 5433, Username: "al ice", Password: password, SSLMode: "verify-full", SSLRootCert: root}
	svc := &Service{}

	failure := errors.New("the program failed")
	err := svc.WithExternal(bg, conn, "my db", func(env []string) error {
		if strings.Contains(strings.Join(env, "\n"), password) {
			t.Error("the password is in the environment")
		}
		got := envMap(env)
		for name, want := range map[string]string{
			"PGHOST": "::1", "PGPORT": "5433", "PGUSER": "al ice", "PGDATABASE": "my db", "PGSSLMODE": "verify-full", "LC_ALL": "C",
		} {
			if got[name] != want {
				t.Errorf("%s = %q, want %q", name, got[name], want)
			}
		}
		for _, name := range []string{"PGPASSWORD", "PGSERVICE", "PGOPTIONS", "PGHOSTADDR"} {
			if v, ok := got[name]; ok {
				t.Errorf("%s = %q, want none", name, v)
			}
		}
		for name, want := range map[string]string{
			"PGPASSFILE":    `*:*:*:*:p\:a\\ss'"$ é` + "\n",
			"PGSSLROOTCERT": root,
		} {
			data, err := os.ReadFile(got[name])
			if err != nil || string(data) != want {
				t.Errorf("%s holds %q, %v, want %q", name, data, err, want)
			}
			if runtime.GOOS == "windows" {
				continue
			}
			for path, mode := range map[string]os.FileMode{got[name]: 0o600, filepath.Dir(got[name]): 0o700} {
				if info, err := os.Stat(path); err != nil || info.Mode().Perm() != mode {
					t.Errorf("%s: %v, %v, want %o", path, info.Mode(), err, mode)
				}
			}
		}
		return failure
	})
	if !errors.Is(err, failure) {
		t.Errorf("err = %v", err)
	}
	if left, _ := os.ReadDir(dir); len(left) != 0 {
		t.Errorf("left behind: %v", left)
	}
}

func TestWithExternalWithoutAPassword(t *testing.T) {
	inTempDir(t)
	err := (&Service{}).WithExternal(bg, model.Connection{Host: "localhost", Port: 5432, Username: "u"}, "", func(env []string) error {
		got := envMap(env)
		if _, ok := got["PGPASSFILE"]; ok {
			t.Error("there is a password file, so ~/.pgpass is not read")
		}
		if got["PGDATABASE"] != "postgres" || got["PGSSLMODE"] != "prefer" {
			t.Errorf("env = %v", got)
		}
		return nil
	})
	if err != nil {
		t.Error(err)
	}
}

func TestLibpqNeeded(t *testing.T) {
	for _, tc := range []struct {
		mode, root string
		want       int
		refused    bool
	}{
		{"", "", 0, false},
		{"require", "", 0, false},
		{"verify-full", "pem", 0, false},
		{"verify-ca", "pem", 0, false},
		{"verify-full", "", 16, false},
		{"verify-full", " \n", 16, false},
		{"verify-ca", "", 0, true},
	} {
		got, err := LibpqNeeded(model.Connection{Host: "h", SSLMode: tc.mode, SSLRootCert: tc.root})
		if got != tc.want || (err != nil) != tc.refused {
			t.Errorf("%q, root %q: %d, %v", tc.mode, tc.root, got, err)
		}
	}
}

func TestWithExternalRefusesWhatLibpqCannotDo(t *testing.T) {
	dir := inTempDir(t)
	for name, conn := range map[string]model.Connection{
		"verify-ca without a root": {Host: "h", SSLMode: "verify-ca"},
		"a line break":             {Host: "h", Password: "a\nb"},
	} {
		err := (&Service{}).WithExternal(bg, conn, "", func([]string) error { t.Errorf("%s: it ran", name); return nil })
		var invalid *model.ValidationError
		if !errors.As(err, &invalid) {
			t.Errorf("%s: err = %v, want a validation error", name, err)
		}
	}
	if left, _ := os.ReadDir(dir); len(left) != 0 {
		t.Errorf("left behind: %v", left)
	}
}

// echo is a server that sends back what it gets, and then closes.
func echo(t *testing.T) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go func() {
				defer c.Close()
				_, _ = io.CopyN(c, c, 4)
			}()
		}
	}()
	return l.Addr().String()
}

func TestWithExternalOpensADoorToTheTunnel(t *testing.T) {
	inTempDir(t)
	var logs bytes.Buffer
	before := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(before) })

	svc, _ := sshService(t)
	srv := bastion(t, echo(t))
	conn := through(srv, model.Connection{Port: 5432, Username: "u", Password: "needle-db", SSHSecret: sshPassword})
	never := func([]string) error { t.Error("it ran without the tunnel"); return nil }
	trust(t, svc, svc.WithExternal(bg, conn, "", never))

	var address string
	err := svc.WithExternal(bg, conn, "", func(env []string) error {
		got := envMap(env)
		// The name stays the real one, for the check of the certificate.
		if got["PGHOST"] != dbHost || got["PGHOSTADDR"] != "127.0.0.1" || got["PGPORT"] == "5432" {
			t.Errorf("env = %v", got)
		}
		if all := strings.Join(env, "\n"); strings.Contains(all, "needle-db") || strings.Contains(all, sshPassword) {
			t.Error("a secret is in the environment")
		}
		address = net.JoinHostPort(got["PGHOSTADDR"], got["PGPORT"])
		// Twice, as pg_dump connects again to cancel its query.
		for range 2 {
			c, err := net.Dial("tcp", address)
			if err != nil {
				t.Fatal(err)
			}
			_ = c.SetDeadline(time.Now().Add(5 * time.Second))
			_, _ = c.Write([]byte("ping"))
			if data, err := io.ReadAll(c); string(data) != "ping" || err != nil {
				t.Errorf("= %q, %v", data, err)
			}
			c.Close()
		}
		// One that is still open when the program ends.
		if _, err := net.Dial("tcp", address); err != nil {
			t.Error(err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if c, err := net.Dial("tcp", address); err == nil {
		c.Close()
		t.Error("the door is still open")
	}
	if strings.Contains(logs.String(), "needle") {
		t.Errorf("a secret in the log: %s", logs.String())
	}
}

func TestWithExternalSaysWhyTheTunnelFailed(t *testing.T) {
	inTempDir(t)
	svc, _ := sshService(t)

	srv := bastion(t, echo(t))
	conn := through(srv, model.Connection{Port: 5432, SSHSecret: sshPassword})
	trust(t, svc, svc.WithExternal(bg, conn, "", func([]string) error { return nil }))

	conn.Host = "other.internal" // the SSH server does not know it
	err := svc.WithExternal(bg, conn, "", func(env []string) error {
		got := envMap(env)
		c, err := net.Dial("tcp", net.JoinHostPort(got["PGHOSTADDR"], got["PGPORT"]))
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
		_, _ = io.ReadAll(c)
		return errors.New("server closed the connection unexpectedly")
	})
	if err == nil || !strings.Contains(err.Error(), "could not reach other.internal:5432") {
		t.Errorf("err = %v, want the reason of the tunnel", err)
	}
}
