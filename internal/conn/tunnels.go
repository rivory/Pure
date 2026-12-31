package conn

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net"
	"strconv"
	"time"

	"pureSQL/internal/model"
	"pureSQL/internal/sshtunnel"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// sshConnectTimeout replaces connectTimeout for a connection through an SSH
// server: there are two servers to reach and to sign in to.
const sshConnectTimeout = 20 * time.Second

func connectTimeoutOf(conn model.Connection) time.Duration {
	if conn.SSH.Enabled {
		return sshConnectTimeout
	}
	return connectTimeout
}

// tunnelKey identifies a tunnel: the pools and the sessions of a connection
// share one. The settings are part of it, so that a try with another password
// does not disturb the tunnel in use.
type tunnelKey struct {
	id       uuid.UUID
	settings string
}

// tunnelSettings identifies the settings a tunnel is opened with, the secret
// included, as a hash.
func tunnelSettings(conn model.Connection) string {
	if !conn.SSH.Enabled {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256(fmt.Appendf(nil, "%q %q", fmt.Sprintf("%+v", conn.SSH), conn.SSHSecret)))
}

// UseHostKeys gives the service the known SSH servers. Without it, every SSH
// server is refused. Call it once, before the service is used.
func (c *Service) UseHostKeys(keys *sshtunnel.HostKeys) { c.hostKeys = keys }

// TrustSSHHost saves the key an SSH server showed, once the user has checked its
// fingerprint. Only the key that this service saw at that address can be saved.
func (c *Service) TrustSSHHost(address, fingerprint string) error {
	if err := c.ready(); err != nil {
		return err
	}
	return c.hostKeys.Trust(address, fingerprint)
}

func newTunnel(conn model.Connection, keys *sshtunnel.HostKeys) *sshtunnel.Dialer {
	return sshtunnel.New(sshtunnel.Config{SSH: conn.SSH, Secret: conn.SSHSecret, HostKeys: keys})
}

// tunnel returns the tunnel of a connection, or nil when it has none. It is not
// connected yet.
func (c *Service) tunnel(conn model.Connection) *sshtunnel.Dialer {
	if !conn.SSH.Enabled {
		return nil
	}
	key := tunnelKey{id: conn.Uuid, settings: tunnelSettings(conn)}

	c.tunnelMu.Lock()
	defer c.tunnelMu.Unlock()
	d := c.tunnels[key]
	if d == nil {
		d = newTunnel(conn, c.hostKeys)
		if c.tunnelsClosed {
			d.Close()
			return d
		}
		if c.tunnels == nil {
			c.tunnels = make(map[tunnelKey]*sshtunnel.Dialer)
		}
		c.tunnels[key] = d
	}

	return d
}

// retireTunnels forgets the tunnels of a connection, except the one with the
// settings to keep. Each closes once the pools and sessions on it are gone.
func (c *Service) retireTunnels(id uuid.UUID, keep string) {
	c.tunnelMu.Lock()
	defer c.tunnelMu.Unlock()
	for key, d := range c.tunnels {
		if key.id == id && key.settings != keep {
			delete(c.tunnels, key)
			d.Retire()
		}
	}
}

// forgetTunnel forgets the tunnel of settings that did not work, with its secret.
func (c *Service) forgetTunnel(conn model.Connection) {
	key := tunnelKey{id: conn.Uuid, settings: tunnelSettings(conn)}

	c.tunnelMu.Lock()
	defer c.tunnelMu.Unlock()
	if d := c.tunnels[key]; d != nil {
		delete(c.tunnels, key)
		d.Retire()
	}
}

// closeTunnels closes every tunnel, and refuses new ones.
func (c *Service) closeTunnels() {
	c.tunnelMu.Lock()
	defer c.tunnelMu.Unlock()
	c.tunnelsClosed = true
	for key, d := range c.tunnels {
		delete(c.tunnels, key)
		d.Close()
	}
}

// connectTunnel opens the tunnel, when there is one, before the driver needs it:
// the driver may try twice, and wraps the error.
func connectTunnel(ctx context.Context, tunnel *sshtunnel.Dialer) error {
	if tunnel == nil {
		return nil
	}
	return tunnel.Connect(ctx)
}

// useTunnel makes the driver connect through tunnel, when there is one. TLS is
// not touched: it goes from here to the database, inside the tunnel, and checks
// the name of the database host.
func useTunnel(config *pgx.ConnConfig, tunnel *sshtunnel.Dialer) {
	if tunnel == nil {
		return
	}
	// The SSH server looks the name up: it may mean nothing here.
	config.LookupFunc = func(_ context.Context, host string) ([]string, error) {
		return []string{host}, nil
	}
	// Always the address of the settings: to cancel a query, the driver dials
	// what the connection says its remote address is.
	address := net.JoinHostPort(config.Host, strconv.Itoa(int(config.Port)))
	config.DialFunc = func(ctx context.Context, network, _ string) (net.Conn, error) {
		return tunnel.DialContext(ctx, network, address)
	}
}
