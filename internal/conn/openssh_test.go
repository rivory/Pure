package conn

import (
	"context"
	"errors"
	"os"
	"strconv"
	"testing"
	"time"

	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"

	"github.com/jackc/pgx/v5/pgconn"
)

// TestThroughOpenSSH connects through a real OpenSSH server. CI starts one with
// scripts/ssh-test-server.sh; without PURESQL_TEST_SSH_PORT the test is skipped.
//
//   - PURESQL_TEST_SSH_PORT: its port on 127.0.0.1
//   - PURESQL_TEST_SSH_DB_HOST: the PostgreSQL server, as seen from it
//   - PURESQL_TEST_SSH_KEY: a private key it accepts, with the passphrase in
//     PURESQL_TEST_SSH_PASSPHRASE
func TestThroughOpenSSH(t *testing.T) {
	port, err := strconv.Atoi(os.Getenv("PURESQL_TEST_SSH_PORT"))
	if err != nil {
		t.Skip("PURESQL_TEST_SSH_PORT not set")
	}
	server := pgtest.Server(t)
	password := server.Password
	server.Host, server.Port = os.Getenv("PURESQL_TEST_SSH_DB_HOST"), 5432
	server.SSLMode = model.SSLPrefer // the image of PostgreSQL has no TLS

	for _, tc := range []struct {
		auth, key, secret string
	}{
		{auth: model.SSHAuthPassword, secret: "tunnel-password"},
		{auth: model.SSHAuthKey, key: os.Getenv("PURESQL_TEST_SSH_KEY"), secret: os.Getenv("PURESQL_TEST_SSH_PASSPHRASE")},
	} {
		t.Run(tc.auth, func(t *testing.T) {
			svc, _ := sshService(t)
			conn := server
			conn.SSH = model.SSH{Enabled: true, Host: "127.0.0.1", Port: port, User: "tunnel", Auth: tc.auth, KeyPath: tc.key}
			creds := model.Credentials{Password: password, SSHSecret: tc.secret}

			_, err := svc.Add(bg, conn, creds)
			trust(t, svc, err)
			saved, err := svc.Add(bg, conn, creds)
			if err != nil {
				t.Fatal(err)
			}
			if err := svc.SetActive(bg, saved); err != nil {
				t.Fatal(err)
			}
			if err := ping(svc); err != nil {
				t.Fatal(err)
			}

			s, err := svc.OpenSession(bg, saved.Uuid.String(), "", nil)
			if err != nil {
				t.Fatal(err)
			}
			defer s.Close(bg)
			ctx, cancel := context.WithTimeout(bg, 200*time.Millisecond)
			defer cancel()
			_, err = s.Conn.Exec(ctx, "SELECT pg_sleep(20)")
			var pg *pgconn.PgError
			if !errors.As(err, &pg) || pg.Code != "57014" {
				t.Errorf("err = %v, want the server's cancel", err)
			}
			if _, err := s.Conn.Exec(bg, "SELECT 1"); err != nil {
				t.Errorf("the session after a cancel: %v", err)
			}
		})
	}
}
