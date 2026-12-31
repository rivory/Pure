package model

import (
	"log/slog"
	"net"
	"net/url"
	"strconv"
	"strings"

	"github.com/google/uuid"
)

type ConnectionType string

const (
	Postgres ConnectionType = "postgres"
	Mysql    ConnectionType = "mysql"
)

// MaxStatementTimeout is the longest statement timeout, in seconds: a day.
const MaxStatementTimeout = 24 * 60 * 60

// DefaultDatabase is the database a connection points at when none is set.
const DefaultDatabase = "postgres"

// SSL modes a connection accepts. The empty mode means "automatic", see
// ResolveSSLMode. require encrypts without checking the server's certificate.
// verify-ca checks that a trusted authority signed it, verify-full also checks
// that it is for the host. Both verify modes trust the connection's root
// certificate (SSLRootCert), or the system roots when it has none.
const (
	SSLAuto       = ""
	SSLDisable    = "disable"
	SSLPrefer     = "prefer"
	SSLRequire    = "require"
	SSLVerifyCA   = "verify-ca"
	SSLVerifyFull = "verify-full"
)

type Connection struct {
	ID       int            `json:"id"`
	Uuid     uuid.UUID      `json:"uuid"`
	Name     string         `json:"name"`
	Type     ConnectionType `json:"type"`
	Host     string         `json:"host"`
	Port     int            `json:"port"`
	Username string         `json:"username"`
	// Database is the database the connection works in. Empty means
	// DefaultDatabase.
	Database string `json:"database"`
	// SSLMode is "", "disable", "prefer" or "require". Empty means prefer for
	// a local host and require otherwise.
	SSLMode string `json:"sslMode"`
	// SSLRootCert is the PEM text of the root certificate the verify modes
	// trust. It is public data, so unlike the password it goes to the frontend.
	SSLRootCert string `json:"sslRootCert"`
	// SavePassword says that the password is kept in the system keychain. When
	// false it is asked for again in each session. It can only be true on a
	// computer with a keychain: the service turns it off elsewhere.
	SavePassword bool `json:"savePassword"`
	// ReadOnly starts every session of the connection read only. It guards
	// against mistakes, it is not a permission: SQL can turn it off.
	ReadOnly bool `json:"readOnly"`
	// Production makes a query tab ask before running anything that is not
	// clearly a read.
	Production bool `json:"production"`
	// StatementTimeout stops a statement of a query tab after that many
	// seconds. 0 leaves the server's setting.
	StatementTimeout int `json:"statementTimeout"`
	// SSH is the server the connection goes through, when enabled.
	SSH SSH `json:"ssh"`
	// Password is never sent to or received from the frontend. It is filled
	// from the secrets store just before a DSN is built.
	Password string `json:"-"`
	// SSHSecret is the password of the SSH user or the passphrase of the key.
	// Like Password, it never crosses to the frontend. Empty means not known.
	SSHSecret string `json:"-"`
}

// LogValue makes a Connection safe to log: it lists the settings that help to
// diagnose a problem and leaves the password out, so passing a Connection (or a
// pointer to one) to slog never writes a secret.
func (c Connection) LogValue() slog.Value {
	return slog.GroupValue(
		slog.String("uuid", c.Uuid.String()),
		slog.String("name", c.Name),
		slog.String("host", c.Host),
		slog.Int("port", c.Port),
		slog.String("username", c.Username),
		slog.String("database", c.Database),
		slog.String("sslMode", c.SSLMode),
		slog.Bool("hasRootCert", c.SSLRootCert != ""),
		slog.Bool("savePassword", c.SavePassword),
		slog.Bool("readOnly", c.ReadOnly),
		slog.Bool("production", c.Production),
		slog.Int("statementTimeout", c.StatementTimeout),
		slog.Any("ssh", c.SSH),
	)
}

// EffectiveDatabase returns the database to connect to: name, or DefaultDatabase
// when name is empty.
func EffectiveDatabase(name string) string {
	if name == "" {
		return DefaultDatabase
	}
	return name
}

// EffectiveDatabase returns the database the connection works in.
func (c Connection) EffectiveDatabase() string {
	return EffectiveDatabase(c.Database)
}

// ResolveSSLMode returns the sslmode to send for the given mode and host. An
// empty mode becomes prefer for a local host (localhost, a loopback address or
// a unix socket path) and require otherwise. It returns an error for a mode
// that is not accepted.
func ResolveSSLMode(mode, host string) (string, error) {
	switch mode {
	case SSLAuto:
		if isLocalHost(host) {
			return SSLPrefer, nil
		}
		return SSLRequire, nil
	case SSLDisable, SSLPrefer, SSLRequire, SSLVerifyCA, SSLVerifyFull:
		return mode, nil
	default:
		return "", invalidf("unknown ssl mode %q: use automatic (empty), disable, prefer, require, verify-ca or verify-full", mode)
	}
}

// Validate reports a setting the connection cannot be used with.
func (c Connection) Validate() error {
	if c.StatementTimeout < 0 || c.StatementTimeout > MaxStatementTimeout {
		return invalidf("the statement timeout is from 0 to %d seconds", MaxStatementTimeout)
	}
	if err := c.SSH.Validate(); err != nil {
		return err
	}
	if c.SSH.Enabled && strings.HasPrefix(c.Host, "/") {
		return invalidf("an SSH tunnel does not reach a unix socket: enter the host name of the database")
	}
	mode, err := ResolveSSLMode(c.SSLMode, c.Host)
	if err != nil {
		return err
	}
	if mode != SSLVerifyCA && mode != SSLVerifyFull {
		return nil
	}
	if strings.HasPrefix(c.Host, "/") {
		return invalidf("ssl mode %q does not apply to a unix socket", mode)
	}
	_, err = c.TLSConfig()
	return err
}

// isLocalHost reports whether host is this machine: localhost, an address of
// 127.0.0.0/8 or ::1 (with or without brackets), or a unix socket directory.
func isLocalHost(host string) bool {
	if strings.HasPrefix(host, "/") {
		return true
	}
	host = unbracket(host)
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func unbracket(host string) string {
	if len(host) >= 2 && host[0] == '[' && host[len(host)-1] == ']' {
		return host[1 : len(host)-1]
	}
	return host
}

// GetDSN returns the connection URL, with the database and the sslmode.
// Credentials are escaped, so they may contain characters such as "@", ":" or
// "/". For a mode that is not valid (see Validate) the mode is sent as is, so
// that the server library refuses it.
func (c Connection) GetDSN() string {
	return c.dsn(c.EffectiveDatabase())
}

// DSNFor is GetDSN for another database of the same server.
func (c Connection) DSNFor(database string) string {
	return c.dsn(EffectiveDatabase(database))
}

func (c Connection) dsn(database string) string {
	mode, err := ResolveSSLMode(c.SSLMode, c.Host)
	if err != nil {
		mode = c.SSLMode
	}

	u := url.URL{
		Scheme: "postgres",
		User:   url.UserPassword(c.Username, c.Password),
		Path:   "/" + database,
	}
	query := url.Values{"sslmode": {mode}}
	if strings.HasPrefix(c.Host, "/") {
		// A unix socket directory goes in the query, the URL host stays empty.
		query.Set("host", c.Host)
		query.Set("port", strconv.Itoa(c.Port))
	} else {
		u.Host = net.JoinHostPort(unbracket(c.Host), strconv.Itoa(c.Port))
	}
	u.RawQuery = query.Encode()

	return u.String()
}

type Table string
