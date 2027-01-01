package model

import (
	"fmt"
	"log/slog"
	"strings"
	"unicode"
)

// How a connection signs in to its SSH server.
const (
	SSHAuthAgent    = "agent"
	SSHAuthKey      = "key"
	SSHAuthPassword = "password"
)

// DefaultSSHPort is the port of an SSH server when none is given.
const DefaultSSHPort = 22

// SSH is the server a connection goes through to reach its database. The host
// and port of the connection are then looked up from that server. It holds no
// secret: see Credentials.
type SSH struct {
	Enabled bool   `json:"enabled"`
	Host    string `json:"host"`
	Port    int    `json:"port"`
	User    string `json:"user"`
	// Auth is SSHAuthAgent, SSHAuthKey or SSHAuthPassword.
	Auth string `json:"auth"`
	// KeyPath is the private key file, for SSHAuthKey. The key itself is read
	// when connecting and is never stored. It may start with "~/".
	KeyPath string `json:"keyPath"`
}

// Normalized trims what was typed and drops what is not used, so that settings
// that mean the same are equal. A tunnel that is off keeps nothing.
func (s SSH) Normalized() SSH {
	if !s.Enabled {
		return SSH{}
	}
	s.Host = unbracket(strings.TrimSpace(s.Host))
	s.User = strings.TrimSpace(s.User)
	s.KeyPath = strings.TrimSpace(s.KeyPath)
	if s.Port == 0 {
		s.Port = DefaultSSHPort
	}
	if s.Auth != SSHAuthKey {
		s.KeyPath = ""
	}

	return s
}

// UsesSecret reports whether signing in can need a password or a passphrase.
func (s SSH) UsesSecret() bool {
	return s.Enabled && s.Auth != SSHAuthAgent
}

// Validate reports a setting the tunnel cannot be used with.
func (s SSH) Validate() error {
	if !s.Enabled {
		return nil
	}
	if s.Host == "" {
		return invalidf("enter the SSH host")
	}
	// These have a meaning in a known_hosts file, where the host is written.
	if strings.ContainsFunc(s.Host, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsControl(r) || strings.ContainsRune("*?!,|#@[]/", r)
	}) {
		return invalidf("the SSH host is not a host name or an address")
	}
	if s.Port < 1 || s.Port > 65535 {
		return invalidf("the SSH port is from 1 to 65535")
	}
	if s.User == "" {
		return invalidf("enter the SSH user")
	}
	switch s.Auth {
	case SSHAuthAgent, SSHAuthPassword:
	case SSHAuthKey:
		if s.KeyPath == "" {
			return invalidf("enter the path of the SSH private key")
		}
	default:
		return invalidf("unknown SSH sign-in %q: use agent, key or password", s.Auth)
	}

	return nil
}

// Credentials are the secrets of a connection. They come from the frontend when
// typed, and never go back to it. They print and log as nothing but whether
// they are there.
type Credentials struct {
	// Password is the password of the database user.
	Password string `json:"password"`
	// SSHSecret is the password of the SSH user, or the passphrase of the key.
	SSHSecret string `json:"sshSecret"`
}

func (c Credentials) String() string {
	return fmt.Sprintf("{password set: %t, ssh secret set: %t}", c.Password != "", c.SSHSecret != "")
}

// GoString keeps %#v from printing the secrets.
func (c Credentials) GoString() string { return "model.Credentials" + c.String() }

// LogValue keeps the secrets out of the log.
func (c Credentials) LogValue() slog.Value { return slog.StringValue(c.String()) }
