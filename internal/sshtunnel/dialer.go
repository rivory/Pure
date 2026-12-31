// Package sshtunnel opens connections through an SSH server, for a database that
// is only reachable from there. The key of the SSH server is always checked (see
// HostKeys): there is no way to turn that off.
package sshtunnel

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"pureSQL/internal/model"

	"golang.org/x/crypto/ssh"
)

const (
	keepAliveEvery = 15 * time.Second
	// keepAlivePatience is how long an answer may take before the tunnel is
	// given up. Longer than the interval: a short loss of network is not worth
	// an open transaction.
	keepAlivePatience = 30 * time.Second
	idleTimeout       = 60 * time.Second
	// refusalHold is how long a refused sign-in is remembered. pgx tries twice
	// when encryption is only preferred, and servers block a client after a few
	// refusals.
	refusalHold = time.Second
)

// Config says where the SSH server is and how to sign in.
type Config struct {
	SSH model.SSH
	// Secret is the password, or the passphrase of the key. Empty is not known.
	Secret   string
	HostKeys *HostKeys
}

// LogValue leaves the secret out.
func (c Config) LogValue() slog.Value { return slog.AnyValue(c.SSH) }

func (c Config) address() string {
	return net.JoinHostPort(strings.ToLower(c.SSH.Host), strconv.Itoa(c.SSH.Port))
}

// Dialer opens connections through one SSH connection, which it opens when first
// needed, again after it was lost, and closes when it has been idle for a while.
// It is safe for concurrent use.
type Dialer struct {
	cfg Config

	keepAliveEvery, keepAlivePatience, idleTimeout time.Duration

	turn chan struct{} // held by the one caller that connects

	mu     sync.Mutex // guards the fields below
	client *ssh.Client
	inUse  int // forwarded connections open, or being opened
	idle   *time.Timer
	// retired: close the SSH connection as soon as nothing uses it.
	retired, closed bool
	refused         error
	refusedAt       time.Time
}

// New returns a dialer. It does not connect.
func New(cfg Config) *Dialer {
	return &Dialer{
		cfg:               cfg,
		keepAliveEvery:    keepAliveEvery,
		keepAlivePatience: keepAlivePatience,
		idleTimeout:       idleTimeout,
		turn:              make(chan struct{}, 1),
	}
}

// Connect opens the SSH connection if it is not open. Calling it before a driver
// uses DialContext gives the error of the tunnel as it is.
func (d *Dialer) Connect(ctx context.Context) error {
	if _, err := d.acquire(ctx); err != nil {
		return err
	}
	d.release()

	return nil
}

// DialContext connects to addr from the SSH server, which also looks its name
// up. The errors are *Error.
func (d *Dialer) DialContext(ctx context.Context, _, addr string) (net.Conn, error) {
	// A connection that was open may have died without a word since: try again
	// with a new one, once.
	for range 2 {
		client, err := d.acquire(ctx)
		if err != nil {
			return nil, err
		}
		channel, err := client.DialContext(ctx, "tcp", addr)
		if err == nil {
			return bridge(channel, addr, d.release), nil
		}
		d.release()

		if ctx.Err() != nil {
			return nil, stopped(StepForward, addr, ctx.Err())
		}
		var refused *ssh.OpenChannelError
		if errors.As(err, &refused) {
			if refused.Reason == ssh.Prohibited {
				return nil, fail(StepForward, err, "The SSH server does not allow a tunnel to %s.", addr)
			}
			return nil, fail(StepForward, err, "The SSH server could not reach %s. Check the host and the port of the database, as seen from that server.", addr)
		}
		d.drop(client)
	}

	return nil, fail(StepReach, nil, "The connection to the SSH server %s was lost.", d.cfg.address())
}

// Retire closes the SSH connection once nothing uses it any more, without the
// idle time.
func (d *Dialer) Retire() {
	d.mu.Lock()
	defer d.mu.Unlock()

	d.retired = true
	if d.inUse == 0 {
		d.closeLocked()
	}
}

// Close closes the SSH connection with everything that goes through it, and
// refuses new connections.
func (d *Dialer) Close() {
	d.mu.Lock()
	defer d.mu.Unlock()

	d.closed = true
	d.closeLocked()
}

// closeLocked closes the SSH connection, if there is one.
func (d *Dialer) closeLocked() {
	if d.idle != nil {
		d.idle.Stop()
	}
	if d.client != nil {
		client := d.client
		d.client = nil
		go client.Close() // it may wait for the network
	}
}

// acquire returns the SSH connection, opening it if needed. It stays open at
// least until release.
func (d *Dialer) acquire(ctx context.Context) (*ssh.Client, error) {
	if client, err := d.current(); client != nil || err != nil {
		return client, err
	}

	select {
	case d.turn <- struct{}{}:
		defer func() { <-d.turn }()
	case <-ctx.Done():
		return nil, stopped(StepReach, d.cfg.address(), ctx.Err())
	}
	// Another caller may have connected, or been refused, meanwhile.
	if client, err := d.current(); client != nil || err != nil {
		return client, err
	}

	client, err := d.connect(ctx)

	d.mu.Lock()
	defer d.mu.Unlock()
	if err != nil {
		if errors.Is(err, ErrAuthFailed) {
			d.refused, d.refusedAt = err, time.Now()
		}
		return nil, err
	}
	if d.closed {
		go client.Close()
		return nil, fail(StepReach, errClosed, "The SSH tunnel is closed.")
	}
	d.client = client
	d.inUse++
	go d.watch(client)

	return client, nil
}

// current returns the open SSH connection, counting the caller as a user, or nil
// when there is none.
func (d *Dialer) current() (*ssh.Client, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	if d.closed {
		return nil, fail(StepReach, errClosed, "The SSH tunnel is closed.")
	}
	if d.client == nil {
		if d.refused != nil && time.Since(d.refusedAt) < refusalHold {
			return nil, d.refused
		}
		return nil, nil
	}
	if d.idle != nil {
		d.idle.Stop()
	}
	d.inUse++

	return d.client, nil
}

// release says that a user of the SSH connection is done.
func (d *Dialer) release() {
	d.mu.Lock()
	defer d.mu.Unlock()

	d.inUse--
	if d.inUse > 0 || d.client == nil {
		return
	}
	if d.retired {
		d.closeLocked()
		return
	}
	client := d.client
	d.idle = time.AfterFunc(d.idleTimeout, func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		if d.inUse == 0 && d.client == client {
			d.closeLocked()
		}
	})
}

// drop forgets a connection that no longer works, and closes it.
func (d *Dialer) drop(client *ssh.Client) {
	d.mu.Lock()
	if d.client == client {
		d.client = nil
	}
	d.mu.Unlock()
	client.Close()
}

// watch keeps the connection alive, and drops it when it ends or stops
// answering.
func (d *Dialer) watch(client *ssh.Client) {
	ended := make(chan struct{})
	go func() {
		_ = client.Wait()
		close(ended)
	}()
	defer d.drop(client)

	tick := time.NewTicker(d.keepAliveEvery)
	defer tick.Stop()
	for {
		select {
		case <-ended:
			return
		case <-tick.C:
		}

		answer := make(chan error, 1)
		go func() {
			_, _, err := client.SendRequest("keepalive@openssh.com", true, nil)
			answer <- err
		}()
		select {
		case <-ended:
			return
		case err := <-answer:
			if err != nil {
				return
			}
		case <-time.After(d.keepAlivePatience):
			slog.Warn("the SSH server stopped answering", "address", d.cfg.address())
			return
		}
	}
}

// connect opens an SSH connection: it reaches the server, checks its key, then
// signs in.
func (d *Dialer) connect(ctx context.Context) (*ssh.Client, error) {
	address := d.cfg.address()

	verify, algorithms, err := d.cfg.HostKeys.verifier(address)
	if err != nil {
		return nil, fail(StepHostKey, err, "The known SSH hosts could not be read, so %s cannot be checked: %s.", address, reason(err))
	}
	methods, signedIn, err := d.cfg.auth(ctx)
	if err != nil {
		return nil, err
	}
	defer signedIn()

	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", address)
	if err != nil {
		if ctx.Err() != nil {
			return nil, stopped(StepReach, address, ctx.Err())
		}
		return nil, fail(StepReach, err, "The SSH server %s could not be reached. Check the SSH host and port.", address)
	}

	// The handshake does not take a context: the deadline and the close stop it.
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	stop := context.AfterFunc(ctx, func() { conn.Close() })

	var host hostCheck
	c, channels, requests, err := ssh.NewClientConn(conn, address, &ssh.ClientConfig{
		User: d.cfg.SSH.User,
		Auth: methods,
		HostKeyCallback: func(name string, remote net.Addr, key ssh.PublicKey) error {
			return host.done(verify(name, remote, key))
		},
		HostKeyAlgorithms: algorithms,
	})
	if err != nil {
		stop()
		conn.Close()
		return nil, d.handshakeError(ctx, err, &host)
	}
	if !stop() {
		c.Close()
		return nil, stopped(StepSignIn, address, ctx.Err())
	}
	_ = conn.SetDeadline(time.Time{})

	return ssh.NewClient(c, channels, requests), nil
}

// hostCheck remembers how the check of the host key went. The key is checked
// again when a long connection changes its session keys, hence the lock.
type hostCheck struct {
	mu     sync.Mutex
	passed bool
	err    error
}

func (h *hostCheck) done(err error) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.passed, h.err = err == nil, err

	return err
}

func (h *hostCheck) result() (bool, error) {
	h.mu.Lock()
	defer h.mu.Unlock()

	return h.passed, h.err
}

// handshakeError says at which step the handshake failed. The library's error is
// not shown: it may quote what the server sent.
func (d *Dialer) handshakeError(ctx context.Context, err error, host *hostCheck) error {
	address := d.cfg.address()
	passed, hostErr := host.result()

	if hostErr != nil {
		var unknown *UnknownHostError
		var changed *ChangedHostError
		if errors.As(hostErr, &unknown) || errors.As(hostErr, &changed) {
			return fail(StepHostKey, hostErr, "%s", hostErr.Error())
		}
		return fail(StepHostKey, hostErr, "The certificate of the SSH server %s is not valid.", address)
	}
	step := StepReach
	if passed {
		step = StepSignIn
	}
	if ctx.Err() != nil {
		return stopped(step, address, ctx.Err())
	}
	if errors.Is(err, os.ErrDeadlineExceeded) {
		return stopped(step, address, context.DeadlineExceeded)
	}
	if !passed {
		return fail(step, err, "%s did not answer as an SSH server that pureSQL can use. Check the SSH host and port.", address)
	}

	user := d.cfg.SSH.User
	switch d.cfg.SSH.Auth {
	case model.SSHAuthAgent:
		return fail(step, ErrAuthFailed, "The SSH server refused the keys of the SSH agent for the user %s.", user)
	case model.SSHAuthKey:
		return fail(step, ErrAuthFailed, "The SSH server refused the key %s for the user %s.", d.cfg.SSH.KeyPath, user)
	default:
		return fail(step, ErrAuthFailed, "The SSH server refused the password of %s, or does not accept passwords.", user)
	}
}
