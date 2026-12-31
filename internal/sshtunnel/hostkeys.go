package sshtunnel

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"os"
	"slices"
	"strings"
	"sync"

	"pureSQL/internal/model"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

// HostKeys knows the keys of SSH servers, from known_hosts files. It reads the
// user's own, and only ever writes to the application's. The files are read at
// each connection, so an edit counts at once. A nil HostKeys knows nothing and
// trusts nobody.
type HostKeys struct {
	own  string   // the file Trust writes to
	read []string // the files that are only read

	mu sync.Mutex
	// pending holds the last unknown key each server showed, by address: only a
	// key seen here, by Go, can be trusted.
	pending map[string]ssh.PublicKey
}

// NewHostKeys returns the keys of the file own, which Trust writes to, and of
// the files in read. Files that do not exist are empty.
func NewHostKeys(own string, read ...string) *HostKeys {
	return &HostKeys{own: own, read: read, pending: make(map[string]ssh.PublicKey)}
}

// Trust saves the key that the server at address showed last, if it has this
// fingerprint. A key that was not seen, or a server that is known by now with
// another key, is refused.
func (h *HostKeys) Trust(address, fingerprint string) error {
	if h == nil {
		return errNoHostKeys
	}
	h.mu.Lock()
	defer h.mu.Unlock()

	key := h.pending[address]
	if key == nil || ssh.FingerprintSHA256(key) != fingerprint {
		return &model.ValidationError{Msg: "This is not the key the SSH server showed. Connect again."}
	}

	known, err := h.load()
	if err != nil {
		return err
	}
	defer known.close()
	err = known.check(address, key)
	if unknown := (*UnknownHostError)(nil); errors.As(err, &unknown) {
		err = appendLine(h.own, knownhosts.Line([]string{address}, key))
	}
	if err != nil {
		return err
	}
	delete(h.pending, address)

	return nil
}

// appendLine adds a line to a file that only the user can read.
func appendLine(path, line string) error {
	old, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if len(old) > 0 && old[len(old)-1] != '\n' {
		line = "\n" + line
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.WriteString(line + "\n"); err != nil {
		f.Close()
		return err
	}

	return f.Close()
}

// verifier returns the check of the server at address, and the key algorithms to
// ask it for. The types of the known keys come first: a server has several keys,
// and one of another type than the known one would look like a changed key.
func (h *HostKeys) verifier(address string) (ssh.HostKeyCallback, []string, error) {
	if h == nil {
		return nil, nil, errNoHostKeys
	}
	known, err := h.load()
	if err != nil {
		return nil, nil, err
	}
	defer known.close() // the files are in memory by now

	check := func(_ string, _ net.Addr, key ssh.PublicKey) error {
		err := known.check(address, key)
		if unknown := (*UnknownHostError)(nil); errors.As(err, &unknown) {
			h.mu.Lock()
			h.pending[address] = key
			h.mu.Unlock()
		}
		return err
	}

	return check, known.algorithms(address), nil
}

// knownKeys is what the files say, at one moment.
type knownKeys struct {
	callback ssh.HostKeyCallback
	lines    map[string][][]byte // the lines of each file read
	original map[string]string   // of a cleaned copy (see readable): its original
}

func (h *HostKeys) load() (*knownKeys, error) {
	k := &knownKeys{lines: map[string][][]byte{}, original: map[string]string{}}
	var paths []string
	for _, path := range append([]string{h.own}, h.read...) {
		if path == "" {
			continue
		}
		data, err := os.ReadFile(path)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			// Not skipped: a key this file has could then pass as unknown.
			k.close()
			return nil, fmt.Errorf("read the known SSH hosts: %w", err)
		}
		readable, err := k.readable(path, data)
		if err != nil {
			k.close()
			return nil, err
		}
		paths = append(paths, readable)
	}

	callback, err := knownhosts.New(paths...)
	if err != nil {
		k.close()
		return nil, fmt.Errorf("read the known SSH hosts: %w", err)
	}
	k.callback = callback

	return k, nil
}

// readable returns path, or the path of a copy without the lines that cannot be
// read (a key type this version does not know, for example). knownhosts refuses
// a whole file for one such line; OpenSSH skips the line, and so does this. The
// copy keeps the line numbers.
func (k *knownKeys) readable(path string, data []byte) (string, error) {
	lines := bytes.Split(data, []byte("\n"))
	k.lines[path] = lines

	cleaned := slices.Clone(lines)
	bad := false
	for i, line := range lines {
		trimmed := bytes.TrimSpace(line)
		if len(trimmed) == 0 || trimmed[0] == '#' {
			continue
		}
		if _, _, _, _, _, err := ssh.ParseKnownHosts(trimmed); err != nil {
			cleaned[i], bad = nil, true
		}
	}
	if !bad {
		return path, nil
	}

	f, err := os.CreateTemp("", "puresql-known-hosts-")
	if err != nil {
		return "", err
	}
	k.original[f.Name()] = path
	if _, err := f.Write(bytes.Join(cleaned, []byte("\n"))); err != nil {
		f.Close()
		return "", err
	}

	return f.Name(), f.Close()
}

// close removes the cleaned copies.
func (k *knownKeys) close() {
	for tmp := range k.original {
		_ = os.Remove(tmp)
	}
}

// check is nil for a known key, *UnknownHostError for a server without a known
// key, and *ChangedHostError for a server with another one.
func (k *knownKeys) check(address string, key ssh.PublicKey) error {
	err := k.callback(address, &net.TCPAddr{}, key)
	if err == nil {
		return nil
	}

	var revoked *knownhosts.RevokedError
	if errors.As(err, &revoked) {
		return &ChangedHostError{Address: address, File: k.file(revoked.Revoked), Line: revoked.Revoked.Line, Revoked: true}
	}
	var mismatch *knownhosts.KeyError
	if !errors.As(err, &mismatch) {
		return err // a certificate that is not valid
	}

	known := k.hostKeys(mismatch.Want)
	if len(known) == 0 {
		return &UnknownHostError{Address: address, KeyType: key.Type(), Fingerprint: ssh.FingerprintSHA256(key)}
	}
	shown := known[0]
	for _, w := range known {
		if w.Key.Type() == key.Type() {
			shown = w
			break
		}
	}

	return &ChangedHostError{Address: address, File: k.file(shown), Line: shown.Line}
}

func (k *knownKeys) file(key knownhosts.KnownKey) string {
	if path, ok := k.original[key.Filename]; ok {
		return path
	}
	return key.Filename
}

// hostKeys drops the certificate authorities: they are not keys of the server.
func (k *knownKeys) hostKeys(keys []knownhosts.KnownKey) []knownhosts.KnownKey {
	return slices.DeleteFunc(slices.Clone(keys), k.isAuthority)
}

func (k *knownKeys) isAuthority(key knownhosts.KnownKey) bool {
	lines := k.lines[k.file(key)]
	if key.Line < 1 || key.Line > len(lines) {
		return false
	}
	return bytes.HasPrefix(bytes.TrimSpace(lines[key.Line-1]), []byte("@cert-authority"))
}

// algorithms returns the host key algorithms to offer, best first. SHA-1
// signatures and DSA are left out. Certificates are asked for only when an
// authority is known for the server: they cannot be checked without one.
func (k *knownKeys) algorithms(address string) []string {
	order := []string{
		ssh.KeyAlgoED25519,
		ssh.KeyAlgoECDSA256, ssh.KeyAlgoECDSA384, ssh.KeyAlgoECDSA521,
		ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256,
	}

	// The keys known for an address are what the check wants instead of a key
	// that nobody has.
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return order
	}
	probe, err := ssh.NewPublicKey(pub)
	if err != nil {
		return order
	}
	var mismatch *knownhosts.KeyError
	if !errors.As(k.callback(address, &net.TCPAddr{}, probe), &mismatch) {
		return order
	}

	known := map[string]bool{}
	for _, w := range k.hostKeys(mismatch.Want) {
		known[w.Key.Type()] = true
	}
	slices.SortStableFunc(order, func(a, b string) int {
		switch ka, kb := known[keyType(a)], known[keyType(b)]; {
		case ka == kb:
			return 0
		case ka:
			return -1
		default:
			return 1
		}
	})
	if slices.ContainsFunc(mismatch.Want, k.isAuthority) {
		order = append([]string{
			ssh.CertAlgoED25519v01,
			ssh.CertAlgoECDSA256v01, ssh.CertAlgoECDSA384v01, ssh.CertAlgoECDSA521v01,
			ssh.CertAlgoRSASHA512v01, ssh.CertAlgoRSASHA256v01,
		}, order...)
	}

	return order
}

// keyType is the type of the keys an algorithm signs with.
func keyType(algorithm string) string {
	if strings.HasPrefix(algorithm, "rsa-sha2-") {
		return ssh.KeyAlgoRSA
	}
	return algorithm
}
