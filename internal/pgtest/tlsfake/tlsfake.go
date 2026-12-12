// Package tlsfake is a PostgreSQL server that only does what a TLS test needs:
// it answers the SSL request, does the TLS handshake with a certificate of a
// root it generated, and then accepts any login. No PostgreSQL install is
// needed, so the tests that use it always run.
package tlsfake

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"net"
	"strconv"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgproto3"
)

// Server is a running fake server. It stops when the test ends.
type Server struct {
	Host string
	Port int
	// RootPEM is the root certificate that signed the server's certificate.
	RootPEM string
}

// Start is StartWithPassword with a server that accepts any login.
func Start(t testing.TB, names ...string) *Server {
	t.Helper()
	return StartWithPassword(t, "", names...)
}

// StartWithPassword is Start for a server that asks for a clear text password
// and refuses any other (SQLSTATE 28P01). An empty password means no check. It
// answers simple queries (a ping) with an empty result.
//
// Its certificate is valid for the given DNS names
// (and for no IP address): connect to Host and expect a host name error unless
// names includes it, or connect by name where the name resolves to Host.
func StartWithPassword(t testing.TB, password string, names ...string) *Server {
	t.Helper()
	root, rootKey, rootPEM := newRoot(t, time.Now().Add(24*time.Hour))
	leaf := newLeaf(t, root, rootKey, names)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })

	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go serve(c, &tls.Config{Certificates: []tls.Certificate{leaf}, MinVersion: tls.VersionTLS12}, password)
		}
	}()

	addr := ln.Addr().(*net.TCPAddr)
	return &Server{Host: addr.IP.String(), Port: addr.Port, RootPEM: rootPEM}
}

// OtherRootPEM returns the certificate of a root that signed nothing.
func OtherRootPEM(t testing.TB) string {
	t.Helper()
	_, _, p := newRoot(t, time.Now().Add(24*time.Hour))
	return p
}

// ExpiredRootPEM returns the certificate of a root whose validity ended.
func ExpiredRootPEM(t testing.TB) string {
	t.Helper()
	_, _, p := newRoot(t, time.Now().Add(-time.Hour))
	return p
}

func serve(c net.Conn, config *tls.Config, password string) {
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(10 * time.Second))

	msg, err := pgproto3.NewBackend(c, c).ReceiveStartupMessage()
	if err != nil {
		return
	}
	if _, ok := msg.(*pgproto3.SSLRequest); !ok {
		return
	}
	if _, err := c.Write([]byte{'S'}); err != nil {
		return
	}

	secure := tls.Server(c, config)
	if err := secure.Handshake(); err != nil {
		return
	}

	b := pgproto3.NewBackend(secure, secure)
	if _, err := b.ReceiveStartupMessage(); err != nil {
		return
	}
	if password != "" {
		b.Send(&pgproto3.AuthenticationCleartextPassword{})
		if b.Flush() != nil || b.SetAuthType(pgproto3.AuthTypeCleartextPassword) != nil {
			return
		}
		msg, err := b.Receive()
		given, ok := msg.(*pgproto3.PasswordMessage)
		if err != nil || !ok || given.Password != password {
			b.Send(&pgproto3.ErrorResponse{Severity: "FATAL", Code: "28P01", Message: "password authentication failed"})
			_ = b.Flush()
			return
		}
	}
	b.Send(&pgproto3.AuthenticationOk{})
	b.Send(&pgproto3.ReadyForQuery{TxStatus: 'I'})
	if err := b.Flush(); err != nil {
		return
	}

	for {
		msg, err := b.Receive()
		if err != nil {
			return
		}
		switch msg.(type) {
		case *pgproto3.Query:
			b.Send(&pgproto3.EmptyQueryResponse{})
			b.Send(&pgproto3.ReadyForQuery{TxStatus: 'I'})
			if b.Flush() != nil {
				return
			}
		case *pgproto3.Terminate:
			return
		}
	}
}

func newRoot(t testing.TB, notAfter time.Time) (*x509.Certificate, *ecdsa.PrivateKey, string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber:          serial(t),
		Subject:               pkix.Name{CommonName: "pureSQL test root"},
		NotBefore:             time.Now().Add(-48 * time.Hour),
		NotAfter:              notAfter,
		IsCA:                  true,
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageCertSign,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		t.Fatal(err)
	}

	return cert, key, string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}

func newLeaf(t testing.TB, root *x509.Certificate, rootKey *ecdsa.PrivateKey, names []string) tls.Certificate {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: serial(t),
		Subject:      pkix.Name{CommonName: "pureSQL test server"},
		DNSNames:     names,
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(24 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, root, &key.PublicKey, rootKey)
	if err != nil {
		t.Fatal(err)
	}

	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}
}

func serial(t testing.TB) *big.Int {
	t.Helper()
	n, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 100))
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// Address is Host:Port.
func (s *Server) Address() string { return net.JoinHostPort(s.Host, strconv.Itoa(s.Port)) }
