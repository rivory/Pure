package conn

import (
	"errors"
	"strings"
	"testing"

	"pureSQL/internal/apperr"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest/tlsfake"
)

// These tests need no PostgreSQL install: they connect to tlsfake.

// A host name that is not an IP address cannot point at the fake server, which
// listens on 127.0.0.1, so the connection goes to the IP and the certificate is
// made for it as a DNS name only. That is what a host name mismatch looks like
// to the client: the certificate is good, the name is not.
func fakeConn(srv *tlsfake.Server, mode, rootPEM string) model.Connection {
	return model.Connection{
		Name: "fake", Type: model.Postgres, Host: srv.Host, Port: srv.Port, Username: "u",
		Password: "p", SSLMode: mode, SSLRootCert: rootPEM,
	}
}

func TestVerifyModesAgainstAServerWithATrustedCertificate(t *testing.T) {
	srv := tlsfake.Start(t, "db.example.com") // not valid for 127.0.0.1

	tests := []struct {
		name    string
		mode    string
		rootPEM string
		wantTLS bool // the error is a TLS (certificate) error
		wantOK  bool
	}{
		{name: "verify-ca with the right root", mode: "verify-ca", rootPEM: srv.RootPEM, wantOK: true},
		{name: "verify-ca with another root", mode: "verify-ca", rootPEM: tlsfake.OtherRootPEM(t), wantTLS: true},
		{name: "verify-ca without a root (system roots)", mode: "verify-ca", wantTLS: true},
		{name: "verify-full with the right root, wrong host name", mode: "verify-full", rootPEM: srv.RootPEM, wantTLS: true},
		{name: "verify-full with another root", mode: "verify-full", rootPEM: tlsfake.OtherRootPEM(t), wantTLS: true},
		{name: "require does not check the certificate", mode: "require", wantOK: true},
		{name: "require ignores a wrong root", mode: "require", rootPEM: tlsfake.OtherRootPEM(t), wantOK: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			err := TestConnection(bg, fakeConn(srv, tc.mode, tc.rootPEM), nil)

			if tc.wantOK {
				if err != nil {
					t.Fatalf("err = %v", err)
				}
				return
			}
			if err == nil {
				t.Fatal("the connection was accepted")
			}
			if got := apperr.From(err).Code; tc.wantTLS && got != apperr.CodeTLS {
				t.Errorf("code = %s (%v), want %s", got, err, apperr.CodeTLS)
			}
		})
	}
}

func TestVerifyFullAcceptsAMatchingHostName(t *testing.T) {
	srv := tlsfake.Start(t, "localhost")
	c := fakeConn(srv, "verify-full", srv.RootPEM)
	c.Host = "localhost" // resolves to 127.0.0.1, where the server listens

	if err := TestConnection(bg, c, nil); err != nil {
		t.Fatal(err)
	}
}

func TestInvalidRootCertificateIsAValidationError(t *testing.T) {
	srv := tlsfake.Start(t, "localhost")

	for _, pem := range []string{"not a certificate", "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----"} {
		err := TestConnection(bg, fakeConn(srv, "verify-ca", pem), nil)
		var ve *model.ValidationError
		if !errors.As(err, &ve) || !strings.Contains(err.Error(), "root certificate") {
			t.Errorf("%q: err = %v, want a validation error about the root certificate", pem, err)
		}
	}
}

// An edited certificate must open a new pool: the DSN does not change.
func TestPoolSettingsIncludeTheRootCertificate(t *testing.T) {
	srv := tlsfake.Start(t, "localhost")
	a := fakeConn(srv, "verify-ca", srv.RootPEM)
	b := fakeConn(srv, "verify-ca", tlsfake.OtherRootPEM(t))

	if poolSettings(a, "postgres") == poolSettings(b, "postgres") {
		t.Error("a different root certificate gives the same pool settings")
	}
	if poolSettings(a, "postgres") != poolSettings(a, "postgres") {
		t.Error("the pool settings are not stable")
	}
}

func TestOpenPoolVerifiesTheCertificate(t *testing.T) {
	srv := tlsfake.Start(t, "db.example.com")

	if _, err := openPool(bg, fakeConn(srv, "verify-ca", tlsfake.OtherRootPEM(t)), "postgres", nil); err == nil ||
		apperr.From(err).Code != apperr.CodeTLS {
		t.Errorf("a wrong root: err = %v, want a TLS error", err)
	}
}
