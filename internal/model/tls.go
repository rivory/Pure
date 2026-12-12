package model

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"strings"
	"time"
)

// TLSConfig returns the TLS settings for the verify modes, and nil for every
// other mode: those are left to the PostgreSQL driver, which builds them from
// the sslmode of the DSN. The root certificate comes from the connection (PEM
// text), not from a file, so that it is saved with the connection and cannot go
// missing.
//
//   - verify-full: the certificate must chain to the roots and be valid for the
//     host.
//   - verify-ca: the certificate must chain to the roots; the host name is not
//     checked. Go cannot do this with the plain tls.Config, so the chain is
//     checked in VerifyPeerCertificate.
//
// With no root certificate the roots are those of the system.
func (c Connection) TLSConfig() (*tls.Config, error) {
	mode, err := ResolveSSLMode(c.SSLMode, c.Host)
	if err != nil {
		return nil, err
	}
	if mode != SSLVerifyCA && mode != SSLVerifyFull {
		return nil, nil
	}

	roots, err := ParseRootCert(c.SSLRootCert)
	if err != nil {
		return nil, err
	}

	host := unbracket(c.Host)
	if mode == SSLVerifyFull {
		return &tls.Config{
			MinVersion: tls.VersionTLS12,
			RootCAs:    roots,
			ServerName: host,
		}, nil
	}

	return &tls.Config{
		MinVersion: tls.VersionTLS12,
		ServerName: host,
		// The default check includes the host name, so it is turned off and
		// the chain is checked here instead.
		InsecureSkipVerify: true, //nolint:gosec // see VerifyPeerCertificate
		VerifyPeerCertificate: func(raw [][]byte, _ [][]*x509.Certificate) error {
			return verifyChain(raw, roots)
		},
	}, nil
}

// ParseRootCert returns the pool of the certificates in PEM text. Empty text
// gives a nil pool, which means the system roots. Text without a certificate is
// a validation error.
func ParseRootCert(pem string) (*x509.CertPool, error) {
	if strings.TrimSpace(pem) == "" {
		return nil, nil
	}
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM([]byte(pem)) {
		return nil, invalidf("the root certificate is not valid PEM text: it must hold at least one certificate")
	}

	return roots, nil
}

// verifyChain checks that the certificates the server sent chain to roots,
// without looking at names.
func verifyChain(raw [][]byte, roots *x509.CertPool) error {
	if len(raw) == 0 {
		return errors.New("the server sent no certificate")
	}

	certs := make([]*x509.Certificate, len(raw))
	for i, der := range raw {
		cert, err := x509.ParseCertificate(der)
		if err != nil {
			return err
		}
		certs[i] = cert
	}

	opts := x509.VerifyOptions{Roots: roots, Intermediates: x509.NewCertPool()}
	for _, cert := range certs[1:] {
		opts.Intermediates.AddCert(cert)
	}
	_, err := certs[0].Verify(opts)

	return err
}

// CertificateInfo is what the form shows of a root certificate, so that the
// user can see what they chose without reading PEM text.
type CertificateInfo struct {
	// Subject and Issuer are the common name, or the whole name when there is
	// none.
	Subject string `json:"subject"`
	Issuer  string `json:"issuer"`
	// NotAfter is the end of validity, in RFC 3339 and UTC.
	NotAfter string `json:"notAfter"`
	Expired  bool   `json:"expired"`
}

// DescribeRootCert describes each certificate in PEM text. Text without a
// certificate is a validation error, as for ParseRootCert.
func DescribeRootCert(text string) ([]CertificateInfo, error) {
	return describeRootCert(text, time.Now())
}

func describeRootCert(text string, now time.Time) ([]CertificateInfo, error) {
	var infos []CertificateInfo
	rest := []byte(text)
	for {
		var block *pem.Block
		block, rest = pem.Decode(rest)
		if block == nil {
			break
		}
		if block.Type != "CERTIFICATE" {
			continue
		}
		cert, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			return nil, invalidf("the root certificate is not valid: %v", err)
		}
		infos = append(infos, CertificateInfo{
			Subject:  nameOf(cert.Subject.CommonName, cert.Subject.String()),
			Issuer:   nameOf(cert.Issuer.CommonName, cert.Issuer.String()),
			NotAfter: cert.NotAfter.UTC().Format(time.RFC3339),
			Expired:  now.After(cert.NotAfter),
		})
	}
	if len(infos) == 0 {
		return nil, invalidf("the root certificate is not valid PEM text: it must hold at least one certificate")
	}

	return infos, nil
}

func nameOf(commonName, full string) string {
	if commonName != "" {
		return commonName
	}
	return full
}
