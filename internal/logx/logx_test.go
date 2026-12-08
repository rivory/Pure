package logx

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"pureSQL/internal/model"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

const secret = "hunter2"

func TestPasswordNeverReachesTheLog(t *testing.T) {
	conn := model.Connection{
		Uuid:     uuid.New(),
		Name:     "prod",
		Host:     "db.example.com",
		Port:     5432,
		Username: "app",
		Password: secret,
	}
	dsn := conn.GetDSN()

	// A real pgx error, and a hand made one that quotes the DSN as a driver
	// or a wrapper might.
	_, parseErr := pgxpool.ParseConfig("postgres://app:" + secret + "@h:5432/db?pool_max_conns=x")
	if parseErr == nil {
		t.Fatal("expected a parse error")
	}
	wrapped := fmt.Errorf("open pool: %w", fmt.Errorf("connect %s: %w", dsn, errors.New("refused")))

	var buf bytes.Buffer
	log := New(&buf)

	log.Info("connection", "conn", conn)
	log.Info("pointer", "conn", &conn)
	log.Info("group", slog.Group("c", slog.String("password", secret), slog.Any("conn", conn)))
	log.Info("dsn under its own key", "dsn", dsn, "Password", secret, "apiToken", secret, "clientSecret", secret)
	log.Info("dsn under an innocent key", "target", dsn)
	log.Info("url", "target", "postgres://u:"+secret+"@h:5432/db")
	log.Info("key value", "target", "host=h user=u password="+secret+" dbname=d")
	log.Info("quoted key value", "target", "host=h password='"+secret+" x' dbname=d")
	log.Error("wrapped dsn error", "err", wrapped)
	log.Error("parse error", "err", parseErr)
	log.Error("message holds "+dsn, "n", 1)
	log.With("conn", conn).WithGroup("g").Info("with", "dsn", dsn, "n", 2)

	out := buf.String()
	if strings.Contains(out, secret) {
		t.Fatalf("password found in the log:\n%s", out)
	}
	// The log is still useful: the settings and the error are there.
	for _, want := range []string{"db.example.com", "refused", `"username":"app"`} {
		if !strings.Contains(out, want) {
			t.Errorf("log lacks %q:\n%s", want, out)
		}
	}
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		var v map[string]any
		if err := json.Unmarshal([]byte(line), &v); err != nil {
			t.Errorf("line is not JSON: %q: %v", line, err)
		}
	}
}

func TestKeyMatchingIsCaseInsensitive(t *testing.T) {
	var buf bytes.Buffer
	New(&buf).Info("x", "PASSWORD", "a1", "My_Secret", "a2", "Token", "a3", "DSN", "a4", "user", "kept")

	out := buf.String()
	for _, v := range []string{"a1", "a2", "a3", "a4"} {
		if strings.Contains(out, `"`+v+`"`) {
			t.Errorf("value %s logged: %s", v, out)
		}
	}
	if !strings.Contains(out, `"user":"kept"`) {
		t.Errorf("an ordinary attribute was lost: %s", out)
	}
}

func TestRedact(t *testing.T) {
	tests := map[string]struct{ in, want string }{
		"plain text":          {"connection refused", "connection refused"},
		"url":                 {"postgres://u:hunter2@h:5432/db", "postgres://u:[redacted]@h:5432/db"},
		"url no password":     {"postgres://u@h:5432/db", "postgres://u@h:5432/db"},
		"url in sentence":     {"cannot parse postgres://u:hunter2@h/db: bad", "cannot parse postgres://u:[redacted]@h/db: bad"},
		"url with at sign":    {"postgres://u:p@ss@h/db", "postgres://u:[redacted]@h/db"},
		"key value":           {"host=h password=hunter2 dbname=d", "host=h password=[redacted] dbname=d"},
		"key value uppercase": {"PASSWORD=hunter2", "PASSWORD=[redacted]"},
		"key value quoted":    {"password='hunter2 x' dbname=d", "password=[redacted] dbname=d"},
		"key value spaced":    {"password = hunter2", "password = [redacted]"},
		"word password only":  {"password authentication failed for user", "password authentication failed for user"},
		"two urls":            {"a://x:1@h b://y:2@h", "a://x:[redacted]@h b://y:[redacted]@h"},
		"email":               {"mail me at a@b.c", "mail me at a@b.c"},
	}
	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			if got := Redact(tc.in); got != tc.want {
				t.Errorf("Redact(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestOpenCreatesPrivateFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "x.log")

	log, closer, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	log.Info("hello", "password", secret)
	if err := closer.Close(); err != nil {
		t.Fatal(err)
	}

	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `"msg":"hello"`) || strings.Contains(string(data), secret) {
		t.Errorf("unexpected log: %s", data)
	}
	if runtime.GOOS != "windows" {
		for p, want := range map[string]os.FileMode{path: 0o600, filepath.Dir(path): 0o700} {
			info, err := os.Stat(p)
			if err != nil {
				t.Fatal(err)
			}
			if got := info.Mode().Perm(); got != want {
				t.Errorf("%s mode = %o, want %o", p, got, want)
			}
		}
	}
}

func TestOpenTightensAnExistingFile(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("no file modes on Windows")
	}
	path := filepath.Join(t.TempDir(), "x.log")
	if err := os.WriteFile(path, []byte("old\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	_, closer, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer closer.Close()

	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := info.Mode().Perm(); got != 0o600 {
		t.Errorf("mode = %o, want 600", got)
	}
}

func TestOpenFailsInsideAFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "f")
	if err := os.WriteFile(file, nil, 0o600); err != nil {
		t.Fatal(err)
	}

	if _, _, err := Open(filepath.Join(file, "x.log")); err == nil {
		t.Fatal("expected an error")
	}
}
