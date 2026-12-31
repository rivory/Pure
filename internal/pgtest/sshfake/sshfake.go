// Package sshfake is an SSH server that only does what a tunnel needs: it signs
// a user in and forwards connections. It runs in the test, on 127.0.0.1.
package sshfake

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"testing"

	"golang.org/x/crypto/ssh"
)

// User is the only user that can sign in.
const User = "tunnel"

// Options say how the server behaves. Set at least one way to sign in.
type Options struct {
	// HostKeys are the keys the server shows; one ED25519 key by default.
	HostKeys []ssh.Signer
	// Password signs the user in; Interactive asks for it through a prompt, as
	// PAM does, instead of directly.
	Password    string
	Interactive bool
	Authorized  ssh.PublicKey
	// Forward connects to the address a client asks for. By default it dials it.
	Forward func(addr string) (net.Conn, error)
	// Prohibited refuses every forwarded connection.
	Prohibited bool
	// Mute ignores the requests of the client, keepalives included.
	Mute bool
}

// Server is a running server.
type Server struct {
	Host     string
	Port     int
	HostKeys []ssh.Signer

	opts Options

	mu     sync.Mutex
	tries  int
	asked  []string
	conns  map[net.Conn]struct{}
	logins int
}

// Start runs a server until the test ends.
func Start(t testing.TB, opts Options) *Server {
	t.Helper()
	return StartAt(t, "127.0.0.1:0", opts)
}

// StartAt is Start at an address of 127.0.0.1.
func StartAt(t testing.TB, address string, opts Options) *Server {
	t.Helper()
	if len(opts.HostKeys) == 0 {
		opts.HostKeys = []ssh.Signer{ED25519(t)}
	}
	if opts.Forward == nil {
		opts.Forward = func(addr string) (net.Conn, error) { return net.Dial("tcp", addr) }
	}
	l, err := net.Listen("tcp", address)
	if err != nil {
		t.Fatal(err)
	}
	host, port, _ := net.SplitHostPort(l.Addr().String())
	n, _ := strconv.Atoi(port)
	s := &Server{Host: host, Port: n, HostKeys: opts.HostKeys, opts: opts, conns: map[net.Conn]struct{}{}}
	t.Cleanup(func() {
		l.Close()
		s.DropAll()
	})

	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			s.mu.Lock()
			s.conns[c] = struct{}{}
			s.mu.Unlock()
			go s.serve(c)
		}
	}()

	return s
}

// Address is host:port.
func (s *Server) Address() string { return net.JoinHostPort(s.Host, strconv.Itoa(s.Port)) }

// DropAll cuts every connection, as a network failure does.
func (s *Server) DropAll() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for c := range s.conns {
		c.Close()
	}
}

// Tries is how many passwords and keys were tried.
func (s *Server) Tries() int { s.mu.Lock(); defer s.mu.Unlock(); return s.tries }

// Logins is how many times the user signed in.
func (s *Server) Logins() int { s.mu.Lock(); defer s.mu.Unlock(); return s.logins }

// Open is how many SSH connections are open.
func (s *Server) Open() int { s.mu.Lock(); defer s.mu.Unlock(); return len(s.conns) }

// Asked lists the addresses clients asked to be connected to.
func (s *Server) Asked() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.asked...)
}

func (s *Server) config() *ssh.ServerConfig {
	config := &ssh.ServerConfig{MaxAuthTries: -1}
	check := func(user string, ok bool) (*ssh.Permissions, error) {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.tries++
		if user != User || !ok {
			return nil, errors.New("refused")
		}
		return nil, nil
	}
	if s.opts.Password != "" {
		if s.opts.Interactive {
			config.KeyboardInteractiveCallback = func(c ssh.ConnMetadata, ask ssh.KeyboardInteractiveChallenge) (*ssh.Permissions, error) {
				answers, err := ask("", "", []string{"Password: "}, []bool{false})
				if err != nil {
					return nil, err
				}
				return check(c.User(), len(answers) == 1 && answers[0] == s.opts.Password)
			}
		} else {
			config.PasswordCallback = func(c ssh.ConnMetadata, password []byte) (*ssh.Permissions, error) {
				return check(c.User(), string(password) == s.opts.Password)
			}
		}
	}
	if s.opts.Authorized != nil {
		config.PublicKeyCallback = func(c ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
			return check(c.User(), string(key.Marshal()) == string(s.opts.Authorized.Marshal()))
		}
	}
	for _, key := range s.opts.HostKeys {
		config.AddHostKey(key)
	}

	return config
}

func (s *Server) serve(c net.Conn) {
	defer func() {
		c.Close()
		s.mu.Lock()
		delete(s.conns, c)
		s.mu.Unlock()
	}()

	conn, channels, requests, err := ssh.NewServerConn(c, s.config())
	if err != nil {
		return
	}
	s.mu.Lock()
	s.logins++
	s.mu.Unlock()
	go func() {
		for r := range requests {
			if r.WantReply && !s.opts.Mute {
				_ = r.Reply(false, nil)
			}
		}
	}()
	go func() {
		for ch := range channels {
			go s.forward(ch)
		}
	}()
	_ = conn.Wait()
}

func (s *Server) forward(ch ssh.NewChannel) {
	var target struct {
		Host       string
		Port       uint32
		OriginHost string
		OriginPort uint32
	}
	if ch.ChannelType() != "direct-tcpip" || ssh.Unmarshal(ch.ExtraData(), &target) != nil {
		_ = ch.Reject(ssh.UnknownChannelType, "unknown")
		return
	}
	addr := net.JoinHostPort(target.Host, strconv.Itoa(int(target.Port)))
	s.mu.Lock()
	s.asked = append(s.asked, addr)
	s.mu.Unlock()
	if s.opts.Prohibited {
		_ = ch.Reject(ssh.Prohibited, "administratively prohibited")
		return
	}
	out, err := s.opts.Forward(addr)
	if err != nil {
		_ = ch.Reject(ssh.ConnectionFailed, "server text: "+err.Error())
		return
	}
	in, requests, err := ch.Accept()
	if err != nil {
		out.Close()
		return
	}
	go ssh.DiscardRequests(requests)
	go func() {
		_, _ = io.Copy(out, in)
		out.Close()
	}()
	_, _ = io.Copy(in, out)
	in.Close()
}

// ED25519 returns a new key.
func ED25519(t testing.TB) ssh.Signer {
	t.Helper()
	_, key, err := ed25519.GenerateKey(rand.Reader)
	return signer(t, key, err)
}

// ECDSA returns a new key of another type.
func ECDSA(t testing.TB) ssh.Signer {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	return signer(t, key, err)
}

func signer(t testing.TB, key any, err error) ssh.Signer {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
	s, err := ssh.NewSignerFromKey(key)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// WriteKey writes a new private key to a file of the test, locked with
// passphrase unless it is empty, and returns its path and its public key.
func WriteKey(t testing.TB, passphrase string) (string, ssh.PublicKey) {
	t.Helper()
	_, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	var block *pem.Block
	if passphrase == "" {
		block, err = ssh.MarshalPrivateKey(crypto.PrivateKey(key), "")
	} else {
		block, err = ssh.MarshalPrivateKeyWithPassphrase(crypto.PrivateKey(key), "", []byte(passphrase))
	}
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "id_ed25519")
	if err := os.WriteFile(path, pem.EncodeToMemory(block), 0o600); err != nil {
		t.Fatal(err)
	}

	return path, signer(t, key, nil).PublicKey()
}
