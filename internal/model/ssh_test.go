package model

import (
	"errors"
	"testing"
)

func TestSSHValidate(t *testing.T) {
	good := SSH{Enabled: true, Host: "bastion.example.com", Port: 22, User: "me", Auth: SSHAuthAgent}
	with := func(change func(*SSH)) SSH { s := good; change(&s); return s }
	for name, tc := range map[string]struct {
		ssh SSH
		ok  bool
	}{
		"off":            {SSH{Host: "* not checked"}, true},
		"agent":          {good, true},
		"password":       {with(func(s *SSH) { s.Auth = SSHAuthPassword }), true},
		"IPv6":           {with(func(s *SSH) { s.Host = "::1" }), true},
		"key":            {with(func(s *SSH) { s.Auth, s.KeyPath = SSHAuthKey, "/k" }), true},
		"key, no path":   {with(func(s *SSH) { s.Auth = SSHAuthKey }), false},
		"no host":        {with(func(s *SSH) { s.Host = "" }), false},
		"no user":        {with(func(s *SSH) { s.User = "" }), false},
		"port 0":         {with(func(s *SSH) { s.Port = 0 }), false},
		"port too large": {with(func(s *SSH) { s.Port = 65536 }), false},
		"unknown auth":   {with(func(s *SSH) { s.Auth = "none" }), false},
		// The host is written in a known_hosts file.
		"a wildcard":   {with(func(s *SSH) { s.Host = "*" }), false},
		"two hosts":    {with(func(s *SSH) { s.Host = "a,b" }), false},
		"another line": {with(func(s *SSH) { s.Host = "a\n*" }), false},
	} {
		err := tc.ssh.Validate()
		var invalid *ValidationError
		if tc.ok != (err == nil) || (err != nil && !errors.As(err, &invalid)) {
			t.Errorf("%s: err = %v, want ok = %t", name, err, tc.ok)
		}
	}

	socket := Connection{Host: "/var/run/postgresql", SSH: good}
	if socket.Validate() == nil {
		t.Error("a unix socket was accepted with a tunnel")
	}
}

func TestSSHNormalized(t *testing.T) {
	in := SSH{Enabled: true, Host: " [::1] ", User: " me ", Auth: SSHAuthPassword, KeyPath: "/k"}
	if got, want := in.Normalized(), (SSH{Enabled: true, Host: "::1", Port: 22, User: "me", Auth: SSHAuthPassword}); got != want {
		t.Errorf("Normalized = %+v, want %+v", got, want)
	}
	in.Enabled = false
	if got := in.Normalized(); got != (SSH{}) {
		t.Errorf("a tunnel that is off = %+v, want nothing kept", got)
	}
}
