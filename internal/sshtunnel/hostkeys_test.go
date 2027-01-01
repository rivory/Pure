package sshtunnel

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"pureSQL/internal/model"
	"pureSQL/internal/pgtest/sshfake"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

// files returns the paths of an application's file and of a user's file, neither
// of which exists. No test reads the real ~/.ssh.
func files(t *testing.T) (own, user string) {
	t.Helper()
	dir := t.TempDir()
	return filepath.Join(dir, "own_known_hosts"), filepath.Join(dir, "user_known_hosts")
}

func write(t *testing.T, path string, lines ...string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
}

func line(address string, key ssh.Signer) string {
	return knownhosts.Line([]string{address}, key.PublicKey())
}

// verify checks a key the way a handshake does.
func verify(t *testing.T, h *HostKeys, address string, key ssh.Signer) error {
	t.Helper()
	check, _, err := h.verifier(address)
	if err != nil {
		t.Fatal(err)
	}
	return check(address, nil, key.PublicKey())
}

func TestAnUnknownHostIsTrustedOnlyWithTheKeyItShowed(t *testing.T) {
	own, user := files(t)
	write(t, user, "# the user's file")
	h := NewHostKeys(own, user)
	key, other := sshfake.ED25519(t), sshfake.ED25519(t)
	fingerprint := ssh.FingerprintSHA256(key.PublicKey())
	const address = "bastion.example.com:2222"

	// Nothing was seen yet, so nothing can be trusted.
	var invalid *model.ValidationError
	if err := h.Trust(address, fingerprint); !errors.As(err, &invalid) {
		t.Errorf("a key that was never seen: err = %v, want a validation error", err)
	}

	var unknown *UnknownHostError
	if err := verify(t, h, address, key); !errors.As(err, &unknown) {
		t.Fatalf("err = %v, want an unknown host", err)
	}
	if unknown.Address != address || unknown.Fingerprint != fingerprint || unknown.KeyType != "ssh-ed25519" {
		t.Errorf("unknown = %+v", unknown)
	}

	if err := h.Trust(address, ssh.FingerprintSHA256(other.PublicKey())); !errors.As(err, &invalid) {
		t.Errorf("another fingerprint: err = %v, want a validation error", err)
	}
	if err := h.Trust("elsewhere:22", fingerprint); !errors.As(err, &invalid) {
		t.Errorf("another address: err = %v, want a validation error", err)
	}
	if _, err := os.Stat(own); err == nil {
		t.Fatal("a refused key was saved")
	}

	if err := h.Trust(address, fingerprint); err != nil {
		t.Fatal(err)
	}
	if err := verify(t, h, address, key); err != nil {
		t.Errorf("after trusting it: %v", err)
	}
	var changed *ChangedHostError
	if err := verify(t, h, address, other); !errors.As(err, &changed) || changed.File != own || changed.Line != 1 {
		t.Errorf("another key: err = %v, want a changed host, line 1 of %s", err, own)
	}
	// The same host on another port is another server.
	if err := verify(t, h, "bastion.example.com:22", key); !errors.As(err, &unknown) {
		t.Errorf("another port: err = %v, want an unknown host", err)
	}

	if data, _ := os.ReadFile(user); string(data) != "# the user's file\n" {
		t.Errorf("the user's file was written: %q", data)
	}
	if info, err := os.Stat(own); err != nil || (runtime.GOOS != "windows" && info.Mode().Perm() != 0o600) {
		t.Errorf("own file: %v, %v, want mode 600", info.Mode(), err)
	}
}

func TestTrustDoesNotReplaceAKeyKnownMeanwhile(t *testing.T) {
	own, user := files(t)
	h := NewHostKeys(own, user)
	key := sshfake.ED25519(t)
	_ = verify(t, h, "h:22", key)
	write(t, user, line("h:22", sshfake.ED25519(t)))

	var changed *ChangedHostError
	if err := h.Trust("h:22", ssh.FingerprintSHA256(key.PublicKey())); !errors.As(err, &changed) {
		t.Errorf("err = %v, want a changed host", err)
	}
	if _, err := os.Stat(own); err == nil {
		t.Error("the key was saved over the known one")
	}
}

func TestTrustKeepsTheLinesOfTheFile(t *testing.T) {
	own, _ := files(t)
	first, second := sshfake.ED25519(t), sshfake.ED25519(t)
	if err := os.WriteFile(own, []byte(line("a:22", first)), 0o600); err != nil { // no newline at the end
		t.Fatal(err)
	}
	h := NewHostKeys(own)
	_ = verify(t, h, "b:22", second)
	if err := h.Trust("b:22", ssh.FingerprintSHA256(second.PublicKey())); err != nil {
		t.Fatal(err)
	}
	for address, key := range map[string]ssh.Signer{"a:22": first, "b:22": second} {
		if err := verify(t, h, address, key); err != nil {
			t.Errorf("%s: %v", address, err)
		}
	}
}

func TestAChangedKeyNamesTheFileAndTheLine(t *testing.T) {
	own, user := files(t)
	known := sshfake.ED25519(t)
	write(t, user,
		"# comment",
		"a.example.com ssh-unheard-of AAAA", // OpenSSH skips what it cannot read
		"not a line",
		line("other:22", known),
		knownhosts.Line([]string{knownhosts.HashHostname("h")}, known.PublicKey()),
	)
	h := NewHostKeys(own, user)

	if err := verify(t, h, "h:22", known); err != nil {
		t.Errorf("the known key: %v", err)
	}
	var changed *ChangedHostError
	err := verify(t, h, "h:22", sshfake.ED25519(t))
	if !errors.As(err, &changed) {
		t.Fatalf("err = %v, want a changed host", err)
	}
	if changed.File != user || changed.Line != 5 || changed.Revoked {
		t.Errorf("changed = %+v, want line 5 of %s", changed, user)
	}
	if !strings.Contains(err.Error(), user) || !strings.Contains(err.Error(), "line 5") {
		t.Errorf("message = %q, want the file and the line", err)
	}
	// A key of another type is not a new server either.
	if err := verify(t, h, "h:22", sshfake.ECDSA(t)); !errors.As(err, &changed) {
		t.Errorf("another type: err = %v, want a changed host", err)
	}
}

func TestTheCopyOfAFileWithBadLinesIsRemoved(t *testing.T) {
	tmp := t.TempDir()
	t.Setenv("TMPDIR", tmp)
	t.Setenv("TMP", tmp)
	own, user := files(t)
	write(t, user, "not a line")

	_ = verify(t, NewHostKeys(own, user), "h:22", sshfake.ED25519(t))

	if left, _ := filepath.Glob(filepath.Join(tmp, "puresql-*")); len(left) > 0 {
		t.Errorf("left behind: %v", left)
	}
}

func TestARevokedKeyIsRefused(t *testing.T) {
	own, user := files(t)
	key := sshfake.ED25519(t)
	write(t, own, line("h:22", key))
	write(t, user, "@revoked * "+strings.SplitN(line("h:22", key), " ", 2)[1])

	var changed *ChangedHostError
	if err := verify(t, NewHostKeys(own, user), "h:22", key); !errors.As(err, &changed) || !changed.Revoked {
		t.Errorf("err = %v, want a revoked key", err)
	}
}

func TestAnUnreadableFileIsAnErrorNotAnUnknownHost(t *testing.T) {
	own, _ := files(t)
	if _, _, err := NewHostKeys(own, t.TempDir()).verifier("h:22"); err == nil { // a directory
		t.Error("a file that cannot be read was skipped")
	}
}

func TestNoHostKeysTrustNobody(t *testing.T) {
	var h *HostKeys
	if _, _, err := h.verifier("h:22"); err == nil {
		t.Error("a nil HostKeys gave a check")
	}
	if err := h.Trust("h:22", "SHA256:x"); err == nil {
		t.Error("a nil HostKeys trusted a key")
	}
}

func TestTheTypesOfTheKnownKeysAreAskedForFirst(t *testing.T) {
	own, user := files(t)
	h := NewHostKeys(own, user)

	_, unknown, _ := h.verifier("h:22")
	if unknown[0] != ssh.KeyAlgoED25519 {
		t.Errorf("an unknown host: %v, want ed25519 first", unknown)
	}
	write(t, user, line("h:22", sshfake.ECDSA(t)))
	_, known, _ := h.verifier("h:22")
	if known[0] != ssh.KeyAlgoECDSA256 || len(known) != len(unknown) {
		t.Errorf("a host with an ecdsa key: %v, want it first and the others kept", known)
	}
	for _, bad := range []string{ssh.KeyAlgoRSA, "ssh-dss"} {
		if slices.Contains(known, bad) {
			t.Errorf("%s is offered", bad)
		}
	}
	if slices.Contains(known, ssh.CertAlgoED25519v01) {
		t.Error("a certificate is asked for without an authority to check it")
	}
}

func TestHostCertificates(t *testing.T) {
	own, user := files(t)
	authority, key := sshfake.ED25519(t), sshfake.ED25519(t)
	write(t, user, "@cert-authority *.example.com "+strings.SplitN(line("x:22", authority), " ", 2)[1])
	h := NewHostKeys(own, user)
	certificate := func(principal string, by ssh.Signer) ssh.Signer {
		cert := &ssh.Certificate{Key: key.PublicKey(), CertType: ssh.HostCert, ValidPrincipals: []string{principal}, ValidBefore: ssh.CertTimeInfinity}
		if err := cert.SignCert(rand.Reader, by); err != nil {
			t.Fatal(err)
		}
		s, err := ssh.NewCertSigner(cert, key)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}

	if _, algorithms, _ := h.verifier("db.example.com:22"); algorithms[0] != ssh.CertAlgoED25519v01 {
		t.Errorf("algorithms = %v, want certificates first", algorithms)
	}
	if err := verify(t, h, "db.example.com:22", certificate("db.example.com", authority)); err != nil {
		t.Errorf("a good certificate: %v", err)
	}
	for name, cert := range map[string]ssh.Signer{
		"for another host":     certificate("other.example.com", authority),
		"by another authority": certificate("db.example.com", sshfake.ED25519(t)),
	} {
		if err := verify(t, h, "db.example.com:22", cert); err == nil {
			t.Errorf("a certificate %s was accepted", name)
		}
	}
	// A server without a certificate is new, not changed: the authority's key is
	// not its key.
	var unknown *UnknownHostError
	if err := verify(t, h, "db.example.com:22", key); !errors.As(err, &unknown) {
		t.Errorf("a plain key: err = %v, want an unknown host", err)
	}
}

// The key of a known_hosts line is public, but a private key pasted there by
// mistake must not show in an error.
func TestErrorsDoNotQuoteTheFile(t *testing.T) {
	own, user := files(t)
	secret := base64.StdEncoding.EncodeToString([]byte("needle-in-file"))
	write(t, user, "h ssh-ed25519 "+secret)
	if err := verify(t, NewHostKeys(own, user), "h:22", sshfake.ED25519(t)); strings.Contains(err.Error(), secret) {
		t.Errorf("err = %v", err)
	}
}
