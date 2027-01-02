package conn

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"pureSQL/internal/apperr"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest"
	"pureSQL/internal/pgtest/sshfake"
	"pureSQL/internal/pgtest/tlsfake"
	"pureSQL/internal/secrets"
	"pureSQL/internal/sshtunnel"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// These tests go through sshfake, an SSH server in the test, to tlsfake or to
// the PostgreSQL server of pgtest.

const sshPassword = "needle-ssh-password"

// dbHost is a name that only the SSH server knows.
const dbHost = "db.internal"

// bastion starts an SSH server that knows dbHost as the server at target.
func bastion(t *testing.T, target string) *sshfake.Server {
	t.Helper()
	return sshfake.Start(t, sshfake.Options{Password: sshPassword, Forward: func(addr string) (net.Conn, error) {
		if !strings.HasPrefix(addr, dbHost+":") {
			return nil, errors.New("no such host")
		}
		return net.Dial("tcp", target)
	}})
}

// through makes conn go through the SSH server.
func through(srv *sshfake.Server, conn model.Connection) model.Connection {
	conn.Host = dbHost
	conn.SSH = model.SSH{Enabled: true, Host: srv.Host, Port: srv.Port, User: sshfake.User, Auth: model.SSHAuthPassword}
	return conn
}

// sshService returns a service that tests connections for real, and that keeps
// the keys it trusts in a file of the test.
func sshService(t *testing.T) (*Service, secrets.Store) {
	t.Helper()
	svc, sec := newService(t)
	svc.UseHostKeys(sshtunnel.NewHostKeys(filepath.Join(t.TempDir(), "known_hosts")))
	t.Cleanup(svc.Close)
	return svc, sec
}

// trust answers the question about the key of the SSH server with yes.
func trust(t *testing.T, svc *Service, err error) {
	t.Helper()
	got := apperr.From(err)
	if got == nil || got.Code != apperr.CodeSSHHostUnknown || got.SSHHost == nil {
		t.Fatalf("err = %#v, want %s", got, apperr.CodeSSHHostUnknown)
	}
	if err := svc.TrustSSHHost(got.SSHHost.Address, got.SSHHost.Fingerprint); err != nil {
		t.Fatal(err)
	}
}

func sshCreds(password string) model.Credentials {
	return model.Credentials{Password: password, SSHSecret: sshPassword}
}

// addThrough saves a connection through srv, trusting it.
func addThrough(t *testing.T, svc *Service, srv *sshfake.Server, conn model.Connection, password string) model.Connection {
	t.Helper()
	conn = through(srv, conn)
	_, err := svc.Add(bg, conn, sshCreds(password))
	trust(t, svc, err)
	saved, err := svc.Add(bg, conn, sshCreds(password))
	if err != nil {
		t.Fatal(err)
	}
	return saved
}

func address(host string, port int) string { return net.JoinHostPort(host, strconv.Itoa(port)) }

func TestTheCertificateIsCheckedThroughTheTunnel(t *testing.T) {
	good := tlsfake.Start(t, dbHost)
	other := tlsfake.Start(t, "localhost") // where the tunnel ends, by address
	for _, tc := range []struct {
		name string
		db   *tlsfake.Server
		root string
		ok   bool
	}{
		{"the database's own name", good, good.RootPEM, true},
		{"another name", other, other.RootPEM, false},
		{"another root", good, tlsfake.OtherRootPEM(t), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, _ := sshService(t)
			srv := bastion(t, address(tc.db.Host, tc.db.Port))
			conn := through(srv, fakeConn(tc.db, "verify-full", tc.root))
			_, err := svc.Add(bg, conn, sshCreds("p"))
			trust(t, svc, err)

			saved, err := svc.Add(bg, conn, sshCreds("p"))
			if !tc.ok {
				if apperr.From(err).Code != apperr.CodeTLS {
					t.Errorf("err = %v, want a TLS error", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if err := svc.SetActive(bg, saved); err != nil {
				t.Errorf("SetActive: %v", err)
			}
			// The test had a tunnel of its own, the pool has another.
			if srv.Logins() != 2 {
				t.Errorf("%d sign-ins, want 2", srv.Logins())
			}
			for _, asked := range srv.Asked() {
				if asked != address(dbHost, tc.db.Port) {
					t.Errorf("asked for %s, want the name as it was typed", asked)
				}
			}
		})
	}
}

// pgx cancels a query by dialling the remote address of the connection, which an
// SSH channel does not have.
func TestTheTunnelAlwaysDialsTheDatabase(t *testing.T) {
	db := tlsfake.Start(t, dbHost)
	srv := bastion(t, address(db.Host, db.Port))
	svc, _ := sshService(t)
	saved := addThrough(t, svc, srv, fakeConn(db, "require", ""), "p")
	conn, err := svc.Resolve(bg, saved.Uuid.String())
	if err != nil {
		t.Fatal(err)
	}
	pool, err := pgxConfig(conn, "postgres")
	if err != nil {
		t.Fatal(err)
	}
	config := pool.ConnConfig
	useTunnel(config, svc.tunnel(conn))

	before := len(srv.Asked())
	c, err := config.DialFunc(bg, "tcp", "0.0.0.0:0")
	if err != nil {
		t.Fatal(err)
	}
	c.Close()
	if asked := srv.Asked()[before:]; len(asked) != 1 || asked[0] != address(dbHost, db.Port) {
		t.Errorf("asked for %v, want the database", asked)
	}
	if got, err := config.LookupFunc(bg, dbHost); err != nil || len(got) != 1 || got[0] != dbHost {
		t.Errorf("LookupFunc = %v, %v: the name must not be looked up here", got, err)
	}
}

func TestErrorsOfTheTunnelHaveTheirCodes(t *testing.T) {
	db := tlsfake.Start(t, dbHost)
	srv := bastion(t, address(db.Host, db.Port))
	svc, _ := sshService(t)
	addThrough(t, svc, srv, fakeConn(db, "require", ""), "p")

	conn := through(srv, fakeConn(db, "require", ""))
	nowhere := conn
	nowhere.Host = "nowhere"
	gone := conn
	gone.SSH.Port = 1
	for _, tc := range []struct {
		name   string
		conn   model.Connection
		secret string
		code   string
		retry  bool
	}{
		{"no secret", conn, "", apperr.CodeSSHSecretRequired, false},
		{"wrong secret", conn, "wrong", apperr.CodeSSHAuthFailed, false},
		{"no such database host", nowhere, sshPassword, apperr.CodeSSHFailed, true},
		{"no SSH server", gone, sshPassword, apperr.CodeSSHFailed, true},
	} {
		tries := srv.Tries()
		_, err := svc.Add(bg, tc.conn, model.Credentials{Password: "p", SSHSecret: tc.secret})
		got := apperr.From(err)
		if got == nil || got.Code != tc.code || got.Retryable != tc.retry {
			t.Errorf("%s: err = %#v, want %s", tc.name, got, tc.code)
			continue
		}
		if strings.Contains(got.Message, "failed to connect to") {
			t.Errorf("%s: message = %q, want the tunnel's own", tc.name, got.Message)
		}
		if srv.Tries()-tries > 1 {
			t.Errorf("%s: %d tries", tc.name, srv.Tries()-tries)
		}
	}

	socket := conn
	socket.Host = "/tmp"
	if _, err := svc.Add(bg, socket, sshCreds("p")); apperr.From(err).Code != apperr.CodeValidation {
		t.Errorf("a unix socket: err = %v, want a validation error", err)
	}
}

// secretsOf returns what the keychain has for a connection.
func secretsOf(sec secrets.Store, conn model.Connection) (password, ssh string) {
	password, _ = sec.Get(conn.Uuid.String())
	ssh, _ = sec.Get(sshKey(conn.Uuid.String()))
	return password, ssh
}

func TestTheSSHSecretIsKeptLikeThePassword(t *testing.T) {
	dir := t.TempDir()
	svc, sec, tested := offlineService(t, dir)
	conn := newConn("c", "")
	conn.SSH = model.SSH{Enabled: true, Host: " bastion ", User: "me", Auth: "password", KeyPath: "/unused"}
	saved, err := svc.Add(bg, conn, sshCreds("needle-db"))
	if err != nil {
		t.Fatal(err)
	}
	id := saved.Uuid.String()

	if want := (model.SSH{Enabled: true, Host: "bastion", Port: 22, User: "me", Auth: "password"}); saved.SSH != want {
		t.Errorf("saved %+v, want %+v", saved.SSH, want)
	}
	if pw, ssh := secretsOf(sec, saved); pw != "needle-db" || ssh != sshPassword {
		t.Errorf("keychain = %q, %q", pw, ssh)
	}
	if (*tested)[0].SSHSecret != sshPassword {
		t.Error("the connection was not tested with the SSH secret")
	}

	// After a restart it comes from the keychain.
	restarted := New(svc.store, sec)
	if got, err := restarted.Resolve(bg, id); err != nil || got.SSHSecret != sshPassword {
		t.Errorf("Resolve after a restart: %v, secret found: %t", err, got.SSHSecret != "")
	}

	// Neither the frontend, the files of the application nor a log get it.
	list, _ := svc.List(bg)
	resolved, _ := svc.Resolve(bg, id)
	var log bytes.Buffer
	slog.New(slog.NewJSONHandler(&log, nil)).Info("x", "conn", resolved, "creds", sshCreds("needle-db"))
	frontend, _ := json.Marshal([]any{list, saved, resolved})
	places := map[string]string{
		"JSON for the frontend": string(frontend),
		"log":                   log.String(),
		"printed credentials":   fmt.Sprintf("%v %+v %#v", sshCreds("needle-db"), sshCreds("needle-db"), sshCreds("needle-db")),
		"tunnel settings":       tunnelSettings(resolved),
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*"))
	if len(files) == 0 {
		t.Fatal("no database file")
	}
	for _, f := range files {
		data, _ := os.ReadFile(f)
		places[filepath.Base(f)] = string(data)
	}
	for where, text := range places {
		if strings.Contains(text, "needle-") {
			t.Errorf("a secret is in the %s", where)
		}
	}

	// A copy has both, and a delete removes both.
	copied, err := svc.Duplicate(bg, id)
	if err != nil {
		t.Fatal(err)
	}
	if pw, ssh := secretsOf(sec, copied); pw != "needle-db" || ssh != sshPassword || copied.SSH != saved.SSH {
		t.Errorf("copy: keychain = %q, %q, ssh = %+v", pw, ssh, copied.SSH)
	}
	if err := svc.Delete(bg, id); err != nil {
		t.Fatal(err)
	}
	if pw, ssh := secretsOf(sec, saved); pw != "" || ssh != "" {
		t.Errorf("after the delete, keychain = %q, %q", pw, ssh)
	}
	if _, ok := svc.sessionGet(sshKey(id)); ok {
		t.Error("the session still has the SSH secret")
	}
}

// The secret of one server is never sent to another.
func TestTheSSHSecretIsDroppedWhenItsServerChanges(t *testing.T) {
	base := model.SSH{Enabled: true, Host: "bastion", Port: 22, User: "me", Auth: "key", KeyPath: "/k"}
	with := func(change func(*model.SSH)) model.SSH { s := base; change(&s); return s }
	for _, tc := range []struct {
		name string
		ssh  model.SSH
		kept bool
	}{
		{"nothing", base, true},
		{"spaces around the host", with(func(s *model.SSH) { s.Host = " bastion " }), true},
		{"the host", with(func(s *model.SSH) { s.Host = "evil" }), false},
		{"the port", with(func(s *model.SSH) { s.Port = 2222 }), false},
		{"the user", with(func(s *model.SSH) { s.User = "root" }), false},
		{"the way to sign in", with(func(s *model.SSH) { s.Auth = "password" }), false},
		{"the key", with(func(s *model.SSH) { s.KeyPath = "/other" }), false},
		{"the tunnel, off", with(func(s *model.SSH) { s.Enabled = false }), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, sec, tested := offlineService(t, t.TempDir())
			conn := newConn("c", "")
			conn.SSH = base
			saved, err := svc.Add(bg, conn, sshCreds("pw"))
			if err != nil {
				t.Fatal(err)
			}
			saved.SSH = tc.ssh

			// Even when the test fails and nothing is saved, it is not sent. The
			// password is typed, as another tunnel asks for it (see reuse_test.go).
			if err := svc.Update(bg, saved, creds("pw")); err != nil {
				t.Fatal(err)
			}

			want := ""
			if tc.kept {
				want = sshPassword
			}
			last := (*tested)[len(*tested)-1]
			if last.SSHSecret != want || last.Password != "pw" {
				t.Errorf("tested with the SSH secret %q, want %q", last.SSHSecret, want)
			}
			if pw, ssh := secretsOf(sec, saved); ssh != want || pw != "pw" {
				t.Errorf("keychain = %q, %q, want the SSH secret %q", pw, ssh, want)
			}
			if got, _ := svc.Resolve(bg, saved.Uuid.String()); got.SSHSecret != want {
				t.Errorf("Resolve gives the SSH secret %q, want %q", got.SSHSecret, want)
			}
		})
	}
}

func TestUpdateOfTheSSHSecret(t *testing.T) {
	svc, sec, _ := offlineService(t, t.TempDir())
	conn := newConn("c", "")
	conn.SSH = model.SSH{Enabled: true, Host: "bastion", User: "me", Auth: "password"}
	saved, err := svc.Add(bg, conn, sshCreds("pw"))
	if err != nil {
		t.Fatal(err)
	}

	if err := svc.Update(bg, saved, model.Credentials{SSHSecret: "new"}); err != nil {
		t.Fatal(err)
	}
	if pw, ssh := secretsOf(sec, saved); pw != "pw" || ssh != "new" {
		t.Errorf("keychain = %q, %q, want the new SSH secret and the old password", pw, ssh)
	}

	saved.SavePassword = false
	if err := svc.Update(bg, saved, model.Credentials{}); err != nil {
		t.Fatal(err)
	}
	if pw, ssh := secretsOf(sec, saved); pw != "" || ssh != "" {
		t.Errorf("saving is off, but keychain = %q, %q", pw, ssh)
	}
	saved.SavePassword = true
	if err := svc.Update(bg, saved, model.Credentials{}); err != nil {
		t.Fatal(err)
	}
	if pw, ssh := secretsOf(sec, saved); pw != "pw" || ssh != "new" {
		t.Errorf("saving is on again, but keychain = %q, %q", pw, ssh)
	}
}

func TestConnectAsksForWhatIsMissing(t *testing.T) {
	db := tlsfake.StartWithPassword(t, "right")
	srv := bastion(t, address(db.Host, db.Port))
	svc, sec := sshService(t)
	conn := newConn("c", "")
	conn.Port, conn.Username, conn.SSLMode, conn.SavePassword = db.Port, "u", "require", false
	saved := addThrough(t, svc, srv, conn, "right")
	id := saved.Uuid.String()
	svc.sessionDelete(id)
	svc.sessionDelete(sshKey(id))

	code := func(err error) string {
		if err == nil {
			return ""
		}
		return apperr.From(err).Code
	}
	if got := code(svc.SetActive(bg, saved)); got != apperr.CodePasswordRequired {
		t.Errorf("SetActive = %s, want %s", got, apperr.CodePasswordRequired)
	}
	if got := code(svc.Connect(bg, id, creds("right"))); got != apperr.CodeSSHSecretRequired {
		t.Errorf("Connect = %s, want %s", got, apperr.CodeSSHSecretRequired)
	}
	if got := code(svc.Connect(bg, id, model.Credentials{Password: "right", SSHSecret: "wrong"})); got != apperr.CodeSSHAuthFailed {
		t.Errorf("Connect = %s, want %s", got, apperr.CodeSSHAuthFailed)
	}
	if got := code(svc.Connect(bg, id, sshCreds("wrong"))); got != apperr.CodeAuthFailed {
		t.Errorf("Connect = %s, want %s", got, apperr.CodeAuthFailed)
	}
	if _, ok := svc.sessionGet(sshKey(id)); ok {
		t.Error("the SSH secret of a failed try was kept")
	}
	if len(svc.tunnels) != 0 {
		t.Errorf("%d tunnels kept after failed tries", len(svc.tunnels))
	}

	if err := svc.Connect(bg, id, sshCreds("right")); err != nil {
		t.Fatal(err)
	}
	if err := svc.SetActive(bg, saved); err != nil {
		t.Errorf("SetActive in the same session: %v", err)
	}
	if pw, ssh := secretsOf(sec, saved); pw != "" || ssh != "" {
		t.Error("a secret that is not saved went to the keychain")
	}

	// Only the SSH secret is asked for when the password is known.
	svc.sessionDelete(sshKey(id))
	if got := code(svc.SetActive(bg, saved)); got != apperr.CodeSSHSecretRequired {
		t.Errorf("SetActive = %s, want %s", got, apperr.CodeSSHSecretRequired)
	}
	if err := svc.Connect(bg, id, model.Credentials{SSHSecret: sshPassword}); err != nil {
		t.Errorf("Connect with the SSH secret only: %v", err)
	}
}

// throughBastion saves the PostgreSQL server of the tests behind an SSH server.
func throughBastion(t *testing.T) (*Service, *sshfake.Server, model.Connection) {
	t.Helper()
	server := pgtest.Server(t)
	srv := bastion(t, address(server.Host, server.Port))
	svc, _ := sshService(t)
	server.Name, server.SSLMode = "through", "prefer"
	return svc, srv, addThrough(t, svc, srv, server, server.Password)
}

func TestPoolsAndSessionsShareATunnel(t *testing.T) {
	svc, srv, saved := throughBastion(t)
	before := srv.Logins()
	activate(t, svc, saved)
	if err := ping(svc); err != nil {
		t.Fatal(err)
	}
	var sessions []*Session
	for range 2 {
		s, err := svc.OpenSession(bg, saved.Uuid.String(), "", nil)
		if err != nil {
			t.Fatal(err)
		}
		sessions = append(sessions, s)
	}
	if n := srv.Logins() - before; n != 1 {
		t.Errorf("%d sign-ins, want 1", n)
	}

	// A rename keeps the sessions and the tunnel they use.
	renamed := saved
	renamed.Name = "renamed"
	if err := svc.Update(bg, renamed, model.Credentials{}); err != nil {
		t.Fatal(err)
	}
	if _, err := sessions[0].Conn.Exec(bg, "SELECT 1"); err != nil {
		t.Errorf("a session after a rename: %v", err)
	}

	// Deleting the connection closes everything, the SSH connection too.
	if err := svc.Delete(bg, saved.Uuid.String()); err != nil {
		t.Fatal(err)
	}
	for _, s := range sessions {
		<-s.Done()
		_ = s.Close(bg)
	}
	eventually(t, 5*time.Second, "the SSH connection to close", func() bool { return srv.Open() == 0 })
}

func TestCancelAndTimeoutThroughTheTunnel(t *testing.T) {
	svc, _, saved := throughBastion(t)
	s, err := svc.OpenSession(bg, saved.Uuid.String(), "", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close(bg)

	ctx, cancel := context.WithTimeout(bg, 200*time.Millisecond)
	defer cancel()
	started := time.Now()
	_, err = s.Conn.Exec(ctx, "SELECT pg_sleep(20)")
	var pg *pgconn.PgError
	if !errors.As(err, &pg) || pg.Code != "57014" {
		t.Errorf("err = %v, want the server's cancel", err)
	}
	if took := time.Since(started); took > cancelDelay {
		t.Errorf("the cancel took %v: the request did not arrive", took)
	}
	// The session lives on.
	if _, err := s.Conn.Exec(bg, "SELECT 1"); err != nil {
		t.Errorf("the session after a cancel: %v", err)
	}

	// The pool closes a connection whose context ends, with a deadline.
	conn, _ := svc.Resolve(bg, saved.Uuid.String())
	err = svc.WithPool(bg, conn, "postgres", func(pool *pgxpool.Pool) error {
		ctx, cancel := context.WithTimeout(bg, 200*time.Millisecond)
		defer cancel()
		started = time.Now()
		_, err := pool.Exec(ctx, "SELECT pg_sleep(20)")
		return err
	})
	if err == nil || time.Since(started) > 5*time.Second {
		t.Errorf("err = %v after %v, want a timeout", err, time.Since(started))
	}
}

func TestTheConnectionComesBackAfterTheTunnelDrops(t *testing.T) {
	svc, srv, saved := throughBastion(t)
	activate(t, svc, saved)
	if err := ping(svc); err != nil {
		t.Fatal(err)
	}
	s, err := svc.OpenSession(bg, saved.Uuid.String(), "", nil)
	if err != nil {
		t.Fatal(err)
	}

	srv.DropAll()
	if _, err := s.Conn.Exec(bg, "SELECT 1"); err == nil || !s.Conn.IsClosed() {
		t.Errorf("err = %v, closed = %t, want the session lost", err, s.Conn.IsClosed())
	}
	_ = s.Close(bg)

	eventually(t, 10*time.Second, "the pool to recover", func() bool { return ping(svc) == nil })
	again, err := svc.OpenSession(bg, saved.Uuid.String(), "", nil)
	if err != nil {
		t.Fatalf("a new session: %v", err)
	}
	_ = again.Close(bg)
}
