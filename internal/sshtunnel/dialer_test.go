package sshtunnel

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"pureSQL/internal/model"
	"pureSQL/internal/pgtest/sshfake"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
)

const (
	password   = "needle-password"
	passphrase = "needle-passphrase"
)

func ctxFor(t *testing.T, d time.Duration) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), d)
	t.Cleanup(cancel)
	return ctx
}

// known returns host keys that hold the keys of the server.
func known(t *testing.T, srv *sshfake.Server) *HostKeys {
	t.Helper()
	own, _ := files(t)
	var lines []string
	for _, key := range srv.HostKeys {
		lines = append(lines, line(srv.Address(), key))
	}
	write(t, own, lines...)
	return NewHostKeys(own)
}

func settings(srv *sshfake.Server, auth, keyPath string) model.SSH {
	return model.SSH{Enabled: true, Host: srv.Host, Port: srv.Port, User: sshfake.User, Auth: auth, KeyPath: keyPath}
}

// passwordDialer returns a dialer that signs in to srv, which it knows.
func passwordDialer(t *testing.T, srv *sshfake.Server) *Dialer {
	t.Helper()
	d := New(Config{SSH: settings(srv, model.SSHAuthPassword, ""), Secret: password, HostKeys: known(t, srv)})
	t.Cleanup(d.Close)
	return d
}

// echo is a server that sends back what it gets, and its address.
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
				_, _ = io.Copy(c, c)
			}()
		}
	}()
	return l.Addr().String()
}

func roundTrip(t *testing.T, c net.Conn) {
	t.Helper()
	if _, err := c.Write([]byte("hello")); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 5)
	if _, err := io.ReadFull(c, buf); err != nil || string(buf) != "hello" {
		t.Fatalf("read %q, %v", buf, err)
	}
}

func eventually(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func wantStep(t *testing.T, err error, step Step, cause error) {
	t.Helper()
	var tunnel *Error
	if !errors.As(err, &tunnel) || tunnel.Step != step {
		t.Fatalf("err = %#v, want the step %q", err, step)
	}
	if cause != nil && !errors.Is(err, cause) {
		t.Errorf("err = %v (%v), want %v", err, tunnel.Err, cause)
	}
	for _, secret := range []string{password, passphrase, "PRIVATE KEY"} {
		if strings.Contains(fmt.Sprintf("%v %+v", err, tunnel.Err), secret) {
			t.Errorf("the error holds a secret: %v", err)
		}
	}
}

func TestSignIn(t *testing.T) {
	keyPath, public := sshfake.WriteKey(t, "")
	lockedPath, lockedPublic := sshfake.WriteKey(t, passphrase)

	tests := []struct {
		name   string
		server sshfake.Options
		auth   string
		key    string
		secret string
		want   error // nil signs in
	}{
		{name: "password", server: sshfake.Options{Password: password}, auth: "password", secret: password},
		{name: "password through a prompt", server: sshfake.Options{Password: password, Interactive: true}, auth: "password", secret: password},
		{name: "wrong password", server: sshfake.Options{Password: "right"}, auth: "password", secret: password, want: ErrAuthFailed},
		{name: "wrong password through a prompt", server: sshfake.Options{Password: "right", Interactive: true}, auth: "password", secret: password, want: ErrAuthFailed},
		{name: "no password", server: sshfake.Options{Password: password}, auth: "password", want: ErrSecretRequired},
		{name: "key", server: sshfake.Options{Authorized: public}, auth: "key", key: keyPath},
		{name: "key, with a passphrase it does not need", server: sshfake.Options{Authorized: public}, auth: "key", key: keyPath, secret: passphrase},
		{name: "another key", server: sshfake.Options{Authorized: lockedPublic}, auth: "key", key: keyPath, want: ErrAuthFailed},
		{name: "locked key", server: sshfake.Options{Authorized: lockedPublic}, auth: "key", key: lockedPath, secret: passphrase},
		{name: "locked key, no passphrase", server: sshfake.Options{Authorized: lockedPublic}, auth: "key", key: lockedPath, want: ErrSecretRequired},
		{name: "locked key, wrong passphrase", server: sshfake.Options{Authorized: lockedPublic}, auth: "key", key: lockedPath, secret: password, want: ErrAuthFailed},
		{name: "server without passwords", server: sshfake.Options{Authorized: public}, auth: "password", secret: password, want: ErrAuthFailed},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			srv := sshfake.Start(t, tc.server)
			d := New(Config{SSH: settings(srv, tc.auth, tc.key), Secret: tc.secret, HostKeys: known(t, srv)})
			defer d.Close()

			err := d.Connect(ctxFor(t, 10*time.Second))
			if tc.want == nil {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			wantStep(t, err, StepSignIn, tc.want)
			if srv.Tries() > 1 {
				t.Errorf("%d tries for one sign-in", srv.Tries())
			}
			if tc.want == ErrSecretRequired && srv.Open() > 0 {
				t.Error("the server was contacted without the secret")
			}
		})
	}
}

func TestAgent(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the agent is not supported on Windows")
	}
	key := sshfake.ED25519(t)
	srv := sshfake.Start(t, sshfake.Options{Authorized: key.PublicKey()})
	dialer := func() *Dialer {
		d := New(Config{SSH: settings(srv, model.SSHAuthAgent, ""), HostKeys: known(t, srv)})
		t.Cleanup(d.Close)
		return d
	}

	t.Setenv("SSH_AUTH_SOCK", "")
	wantStep(t, dialer().Connect(ctxFor(t, 5*time.Second)), StepSignIn, nil)

	// A socket path is short, so not in t.TempDir.
	dir, err := os.MkdirTemp("/tmp", "ps-agent")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	socket := filepath.Join(dir, "s")
	l, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	ring := &signingAgent{Agent: agent.NewKeyring(), signer: key}
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go func() { _ = agent.ServeAgent(ring, c) }()
		}
	}()
	t.Setenv("SSH_AUTH_SOCK", socket)

	ring.empty = true
	wantStep(t, dialer().Connect(ctxFor(t, 5*time.Second)), StepSignIn, ErrAuthFailed)
	ring.empty = false
	if err := dialer().Connect(ctxFor(t, 5*time.Second)); err != nil {
		t.Fatal(err)
	}
}

// signingAgent is an agent that holds one key.
type signingAgent struct {
	agent.Agent
	signer ssh.Signer
	empty  bool
}

func (a *signingAgent) List() ([]*agent.Key, error) {
	if a.empty {
		return nil, nil
	}
	pub := a.signer.PublicKey()
	return []*agent.Key{{Format: pub.Type(), Blob: pub.Marshal()}}, nil
}
func (a *signingAgent) Sign(_ ssh.PublicKey, data []byte) (*ssh.Signature, error) {
	return a.signer.Sign(nil, data)
}

func TestKeyFilesThatCannotBeUsed(t *testing.T) {
	dir := t.TempDir()
	junk := filepath.Join(dir, "junk")
	write(t, junk, "-----BEGIN OPENSSH PRIVATE KEY-----", "bmVlZGxlLWp1bms=", "-----END OPENSSH PRIVATE KEY-----")
	_, public := sshfake.WriteKey(t, "")
	pub := filepath.Join(dir, "id.pub")
	write(t, pub, string(ssh.MarshalAuthorizedKey(public)))
	big := filepath.Join(dir, "big")
	write(t, big, strings.Repeat("needle", maxKeySize))

	for path, want := range map[string]string{
		filepath.Join(dir, "none"): "could not be read",
		dir:                        "it is not a file",
		junk:                       "not a private key",
		pub:                        "without .pub",
		big:                        "too large",
		"relative/key":             "whole path",
	} {
		_, err := loadKey(path, "")
		wantStep(t, err, StepSignIn, nil)
		if !strings.Contains(err.Error(), want) || strings.Contains(err.Error(), "bmVlZGxl") {
			t.Errorf("%s: err = %v, want %q and nothing of the file", path, err, want)
		}
	}
}

func TestAKeyInTheHomeDirectory(t *testing.T) {
	path, _ := sshfake.WriteKey(t, "")
	t.Setenv("HOME", filepath.Dir(path))
	t.Setenv("USERPROFILE", filepath.Dir(path))
	if _, err := loadKey("~/"+filepath.Base(path), ""); err != nil {
		t.Error(err)
	}
}

func TestAnUnknownServerGetsNoPassword(t *testing.T) {
	srv := sshfake.Start(t, sshfake.Options{Password: password})
	own, _ := files(t)
	keys := NewHostKeys(own)
	cfg := Config{SSH: settings(srv, model.SSHAuthPassword, ""), Secret: password, HostKeys: keys}
	d := New(cfg)
	defer d.Close()

	err := d.Connect(ctxFor(t, 5*time.Second))
	wantStep(t, err, StepHostKey, nil)
	var unknown *UnknownHostError
	if !errors.As(err, &unknown) || srv.Tries() != 0 {
		t.Fatalf("err = %v after %d tries, want an unknown host and no try", err, srv.Tries())
	}

	if err := keys.Trust(unknown.Address, unknown.Fingerprint); err != nil {
		t.Fatal(err)
	}
	if err := d.Connect(ctxFor(t, 5*time.Second)); err != nil {
		t.Errorf("after trusting it: %v", err)
	}

	// The same address with another key: refused, and no password sent.
	d.Close()
	srv2 := sshfake.Start(t, sshfake.Options{Password: password})
	write(t, own, line(srv2.Address(), srv.HostKeys[0]))
	cfg.SSH.Port = srv2.Port
	changedDialer := New(cfg)
	defer changedDialer.Close()
	err = changedDialer.Connect(ctxFor(t, 5*time.Second))
	wantStep(t, err, StepHostKey, nil)
	var changed *ChangedHostError
	if !errors.As(err, &changed) || srv2.Tries() != 0 {
		t.Errorf("err = %v after %d tries, want a changed host and no try", err, srv2.Tries())
	}

	// Without known hosts there is no connection at all.
	cfg.HostKeys = nil
	wantStep(t, New(cfg).Connect(ctxFor(t, 5*time.Second)), StepHostKey, errNoHostKeys)
}

// A server with several keys must be asked for the known one, or it looks
// changed.
func TestAServerWithSeveralKeys(t *testing.T) {
	ed, ec := sshfake.ED25519(t), sshfake.ECDSA(t)
	srv := sshfake.Start(t, sshfake.Options{Password: password, HostKeys: []ssh.Signer{ed, ec}})
	for _, key := range []ssh.Signer{ed, ec} {
		own, _ := files(t)
		write(t, own, line(srv.Address(), key))
		d := New(Config{SSH: settings(srv, model.SSHAuthPassword, ""), Secret: password, HostKeys: NewHostKeys(own)})
		if err := d.Connect(ctxFor(t, 5*time.Second)); err != nil {
			t.Errorf("knowing only its %s key: %v", key.PublicKey().Type(), err)
		}
		d.Close()
	}
}

func TestForward(t *testing.T) {
	target := echo(t)
	srv := sshfake.Start(t, sshfake.Options{Password: password, Forward: func(addr string) (net.Conn, error) {
		if addr != "db.internal:5432" {
			return nil, errors.New("no such host")
		}
		return net.Dial("tcp", target)
	}})
	d := passwordDialer(t, srv)
	ctx := ctxFor(t, 10*time.Second)

	// The name means something to the SSH server only.
	c, err := d.DialContext(ctx, "tcp", "db.internal:5432")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	roundTrip(t, c)
	if got := c.RemoteAddr(); got.String() != "db.internal:5432" || got.Network() != "tcp" {
		t.Errorf("RemoteAddr = %s %s, want the database", got.Network(), got)
	}

	_, err = d.DialContext(ctx, "tcp", "nowhere:5432")
	wantStep(t, err, StepForward, nil)
	if !strings.Contains(err.Error(), "nowhere:5432") || strings.Contains(err.Error(), "server text") {
		t.Errorf("err = %v, want the address and not what the server said", err)
	}
	roundTrip(t, c) // the others go on
	if srv.Logins() != 1 {
		t.Errorf("%d sign-ins, want one shared", srv.Logins())
	}

	closed := sshfake.Start(t, sshfake.Options{Password: password, Prohibited: true})
	_, err = passwordDialer(t, closed).DialContext(ctx, "tcp", "db:5432")
	wantStep(t, err, StepForward, nil)
	if !strings.Contains(err.Error(), "does not allow") {
		t.Errorf("err = %v", err)
	}
}

func TestForwardedConnectionsHaveDeadlines(t *testing.T) {
	srv := sshfake.Start(t, sshfake.Options{Password: password})
	c, err := passwordDialer(t, srv).DialContext(ctxFor(t, 5*time.Second), "tcp", echo(t))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()

	if err := c.SetDeadline(time.Now().Add(30 * time.Millisecond)); err != nil {
		t.Fatalf("SetDeadline: %v", err)
	}
	if _, err := c.Read(make([]byte, 1)); !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Errorf("read: %v, want a timeout", err)
	}
	_ = c.SetDeadline(time.Time{})
	roundTrip(t, c)
}

// What the server sends before it closes is read to the end.
func TestNothingIsLostWhenTheServerCloses(t *testing.T) {
	const size = 5 << 20
	srv := sshfake.Start(t, sshfake.Options{Password: password, Forward: func(string) (net.Conn, error) {
		near, far := net.Pipe()
		go func() {
			_, _ = far.Write(bytes.Repeat([]byte("x"), size))
			far.Close()
		}()
		return near, nil
	}})
	c, err := passwordDialer(t, srv).DialContext(ctxFor(t, 10*time.Second), "tcp", "db:1")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if n, err := io.Copy(io.Discard, c); n != size || err != nil {
		t.Errorf("read %d bytes, %v, want %d", n, err, size)
	}
}

func TestReconnectsAfterTheConnectionDrops(t *testing.T) {
	target := echo(t)
	srv := sshfake.Start(t, sshfake.Options{Password: password})
	d := passwordDialer(t, srv)
	ctx := ctxFor(t, 10*time.Second)
	c, err := d.DialContext(ctx, "tcp", target)
	if err != nil {
		t.Fatal(err)
	}
	roundTrip(t, c)

	srv.DropAll()
	if _, err := c.Read(make([]byte, 1)); err == nil {
		t.Error("a dropped connection still reads")
	}
	c.Close()

	// At once, whether or not the dialer has noticed.
	again, err := d.DialContext(ctx, "tcp", target)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	roundTrip(t, again)
}

func TestCancelStopsTheHandshake(t *testing.T) {
	// A server that accepts and says nothing.
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	addr := l.Addr().(*net.TCPAddr)
	own, _ := files(t)
	cfg := Config{Secret: password, HostKeys: NewHostKeys(own), SSH: model.SSH{Enabled: true, Host: "127.0.0.1", Port: addr.Port, User: "u", Auth: "password"}}

	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(50*time.Millisecond, cancel)
	started := time.Now()
	wantStep(t, New(cfg).Connect(ctx), StepReach, context.Canceled)
	wantStep(t, New(cfg).Connect(ctxFor(t, 50*time.Millisecond)), StepReach, context.DeadlineExceeded)
	if took := time.Since(started); took > 3*time.Second {
		t.Errorf("stopping took %v", took)
	}
}

func TestAServerThatIsNotThere(t *testing.T) {
	srv := sshfake.Start(t, sshfake.Options{Password: password})
	cfg := Config{Secret: password, HostKeys: known(t, srv), SSH: settings(srv, "password", "")}
	cfg.SSH.Port = 1
	wantStep(t, New(cfg).Connect(ctxFor(t, 5*time.Second)), StepReach, nil)

	// Something else answers.
	target := echo(t)
	_, port, _ := net.SplitHostPort(target)
	_, _ = fmt.Sscan(port, &cfg.SSH.Port)
	wantStep(t, New(cfg).Connect(ctxFor(t, 5*time.Second)), StepReach, nil)
}

func TestARefusalIsNotRepeatedAtOnce(t *testing.T) {
	srv := sshfake.Start(t, sshfake.Options{Password: "right"})
	d := passwordDialer(t, srv)
	for range 3 {
		wantStep(t, d.Connect(ctxFor(t, 5*time.Second)), StepSignIn, ErrAuthFailed)
	}
	if srv.Tries() != 1 {
		t.Errorf("%d tries, want 1", srv.Tries())
	}
}

func TestIdleTunnelCloses(t *testing.T) {
	srv := sshfake.Start(t, sshfake.Options{Password: password})
	d := passwordDialer(t, srv)
	d.idleTimeout = 50 * time.Millisecond
	target := echo(t)
	c, err := d.DialContext(ctxFor(t, 5*time.Second), "tcp", target)
	if err != nil {
		t.Fatal(err)
	}

	time.Sleep(4 * d.idleTimeout)
	roundTrip(t, c) // in use, so not idle
	c.Close()
	eventually(t, "the idle tunnel to close", func() bool { return srv.Open() == 0 })

	again, err := d.DialContext(ctxFor(t, 5*time.Second), "tcp", target)
	if err != nil {
		t.Fatalf("use after the idle close: %v", err)
	}
	again.Close()
}

func TestRetireWaitsForTheLastUser(t *testing.T) {
	srv := sshfake.Start(t, sshfake.Options{Password: password})
	d := passwordDialer(t, srv)
	c, err := d.DialContext(ctxFor(t, 5*time.Second), "tcp", echo(t))
	if err != nil {
		t.Fatal(err)
	}
	d.Retire()
	roundTrip(t, c)
	c.Close()
	eventually(t, "the retired tunnel to close", func() bool { return srv.Open() == 0 })
}

func TestCloseEndsEverything(t *testing.T) {
	srv := sshfake.Start(t, sshfake.Options{Password: password})
	d := passwordDialer(t, srv)
	c, err := d.DialContext(ctxFor(t, 5*time.Second), "tcp", echo(t))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	d.Close()
	if _, err := c.Read(make([]byte, 1)); err == nil {
		t.Error("a connection outlived the tunnel")
	}
	wantStep(t, d.Connect(ctxFor(t, time.Second)), StepReach, errClosed)
}

func TestASilentServerIsGivenUp(t *testing.T) {
	srv := sshfake.Start(t, sshfake.Options{Password: password, Mute: true})
	d := passwordDialer(t, srv)
	d.keepAliveEvery, d.keepAlivePatience = 20*time.Millisecond, 50*time.Millisecond
	c, err := d.DialContext(ctxFor(t, 5*time.Second), "tcp", echo(t))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	_ = c.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, err := c.Read(make([]byte, 1)); err == nil || errors.Is(err, os.ErrDeadlineExceeded) {
		t.Errorf("read: %v, want the connection dropped", err)
	}

	alive := sshfake.Start(t, sshfake.Options{Password: password})
	d2 := passwordDialer(t, alive)
	d2.keepAliveEvery, d2.keepAlivePatience = 10*time.Millisecond, 2*time.Second
	c2, err := d2.DialContext(ctxFor(t, 5*time.Second), "tcp", echo(t))
	if err != nil {
		t.Fatal(err)
	}
	defer c2.Close()
	time.Sleep(100 * time.Millisecond)
	roundTrip(t, c2)
}

func TestConcurrentUseSharesOneSignIn(t *testing.T) {
	target := echo(t)
	srv := sshfake.Start(t, sshfake.Options{Password: password})
	d := passwordDialer(t, srv)
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() {
			c, err := d.DialContext(ctxFor(t, 10*time.Second), "tcp", target)
			if err != nil {
				t.Error(err)
				return
			}
			roundTrip(t, c)
			c.Close()
		})
	}
	wg.Wait()
	if srv.Logins() != 1 {
		t.Errorf("%d sign-ins, want 1", srv.Logins())
	}
}

func TestTheConfigLogsWithoutItsSecret(t *testing.T) {
	var buf bytes.Buffer
	slog.New(slog.NewJSONHandler(&buf, nil)).Info("x", "config", Config{SSH: model.SSH{Host: "h"}, Secret: password})
	if out := buf.String(); strings.Contains(out, password) || !strings.Contains(out, `"host":"h"`) {
		t.Errorf("log = %s", out)
	}
}

// The bridge costs little next to the encryption. Compare:
// go test -bench Throughput ./internal/sshtunnel
func BenchmarkThroughput(b *testing.B) {
	const size = 64 << 20
	source := func(string) (net.Conn, error) {
		l, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return nil, err
		}
		go func() {
			defer l.Close()
			c, err := l.Accept()
			if err != nil {
				return
			}
			_, _ = io.CopyN(c, zeros{}, size)
			c.Close()
		}()
		return net.Dial("tcp", l.Addr().String())
	}
	srv := sshfake.Start(b, sshfake.Options{Password: password, Forward: source})
	own := filepath.Join(b.TempDir(), "known_hosts")
	if err := os.WriteFile(own, []byte(line(srv.Address(), srv.HostKeys[0])+"\n"), 0o600); err != nil {
		b.Fatal(err)
	}
	d := New(Config{SSH: settings(srv, "password", ""), Secret: password, HostKeys: NewHostKeys(own)})
	defer d.Close()
	if err := d.Connect(context.Background()); err != nil {
		b.Fatal(err)
	}

	for name, dial := range map[string]func() (net.Conn, error){
		"direct": func() (net.Conn, error) { return source("") },
		"tunnel": func() (net.Conn, error) { return d.DialContext(context.Background(), "tcp", "db:1") },
		"channel without the bridge": func() (net.Conn, error) {
			return d.client.Dial("tcp", "db:1")
		},
	} {
		b.Run(name, func(b *testing.B) {
			b.SetBytes(size)
			for b.Loop() {
				c, err := dial()
				if err != nil {
					b.Fatal(err)
				}
				if n, err := io.Copy(io.Discard, struct{ io.Reader }{c}); n != size || err != nil {
					b.Fatal(n, err)
				}
				c.Close()
			}
		})
	}
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) { clear(p); return len(p), nil }
