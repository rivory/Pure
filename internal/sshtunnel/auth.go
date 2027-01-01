package sshtunnel

import (
	"context"
	"crypto/x509"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"pureSQL/internal/model"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
)

// maxKeySize bounds the file read as a private key: one is a few KB.
const maxKeySize = 64 << 10

// auth returns how to sign in, and a function to call once signed in. It fails
// before anything reaches the network when a secret is missing or wrong for the
// key, or when there is no agent.
func (c Config) auth(ctx context.Context) ([]ssh.AuthMethod, func(), error) {
	nothing := func() {}
	switch c.SSH.Auth {
	case model.SSHAuthAgent:
		return agentAuth(ctx)
	case model.SSHAuthKey:
		signer, err := loadKey(c.SSH.KeyPath, c.Secret)
		if err != nil {
			return nil, nothing, err
		}
		return []ssh.AuthMethod{ssh.PublicKeys(signer)}, nothing, nil
	case model.SSHAuthPassword:
		if c.Secret == "" {
			return nil, nothing, fail(StepSignIn, ErrSecretRequired, "Enter the SSH password of %s.", c.SSH.User)
		}
		return passwordAuth(c.Secret), nothing, nil
	default:
		return nil, nothing, fail(StepSignIn, nil, "Choose how to sign in to the SSH server.")
	}
}

// passwordAuth answers with the password once, whether the server asks for it
// directly or through a prompt (keyboard-interactive, as PAM does): a wrong
// password must not count as two tries.
func passwordAuth(password string) []ssh.AuthMethod {
	sent := false
	once := func() (string, error) {
		if sent {
			return "", errors.New("the password was sent already")
		}
		sent = true
		return password, nil
	}

	return []ssh.AuthMethod{
		ssh.PasswordCallback(once),
		ssh.KeyboardInteractive(func(_, _ string, questions []string, echos []bool) ([]string, error) {
			if len(questions) == 0 {
				return nil, nil // a message, not a question
			}
			// A visible answer is not a password.
			if len(questions) != 1 || echos[0] {
				return nil, errors.New("the server asks for something else than a password")
			}
			answer, err := once()
			if err != nil {
				return nil, err
			}
			return []string{answer}, nil
		}),
	}
}

// loadKey reads a private key. The errors name the file, never what is in it.
func loadKey(path, passphrase string) (ssh.Signer, error) {
	full, err := expandHome(path)
	if err != nil {
		return nil, err
	}
	data, err := readKeyFile(full)
	if err != nil {
		return nil, fail(StepSignIn, err, "The SSH key %s could not be read: %s.", path, reason(err))
	}

	signer, err := ssh.ParsePrivateKey(data)
	var locked *ssh.PassphraseMissingError
	if errors.As(err, &locked) {
		if passphrase == "" {
			return nil, fail(StepSignIn, ErrSecretRequired, "Enter the passphrase of the SSH key %s.", path)
		}
		signer, err = ssh.ParsePrivateKeyWithPassphrase(data, []byte(passphrase))
		if errors.Is(err, x509.IncorrectPasswordError) {
			return nil, fail(StepSignIn, ErrAuthFailed, "The passphrase does not open the SSH key %s.", path)
		}
	}
	if err != nil {
		hint := ""
		if _, _, _, _, pubErr := ssh.ParseAuthorizedKey(data); pubErr == nil {
			hint = " It is a public key: choose the file without .pub."
		}
		// The parser's error is dropped: it may quote the file.
		return nil, fail(StepSignIn, nil, "%s is not a private key that pureSQL can read.%s", path, hint)
	}

	return signer, nil
}

func readKeyFile(path string) ([]byte, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("it is not a file")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	data, err := io.ReadAll(io.LimitReader(f, maxKeySize+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxKeySize {
		return nil, errors.New("it is too large to be a key")
	}

	return data, nil
}

// reason is the text of a file error without the path, which the message has.
func reason(err error) string {
	var pathErr *os.PathError
	if errors.As(err, &pathErr) {
		return pathErr.Err.Error()
	}
	return err.Error()
}

// expandHome replaces a leading "~/" with the home directory. Another relative
// path means nothing in an application that has no working directory.
func expandHome(path string) (string, error) {
	if rest, ok := strings.CutPrefix(path, "~/"); ok {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", fail(StepSignIn, err, "The home directory was not found: enter the whole path of the SSH key.")
		}
		return filepath.Join(home, rest), nil
	}
	if !filepath.IsAbs(path) {
		return "", fail(StepSignIn, nil, "Enter the whole path of the SSH key, or start it with ~/.")
	}

	return path, nil
}

// agentAuth signs in with the keys of the SSH agent.
func agentAuth(ctx context.Context) ([]ssh.AuthMethod, func(), error) {
	nothing := func() {}
	if runtime.GOOS == "windows" {
		return nil, nothing, fail(StepSignIn, nil, "The SSH agent is not supported on Windows yet. Use a key file or a password.")
	}
	const missing = "No SSH agent is running, or pureSQL cannot see it. Start one, or use a key file."
	socket := os.Getenv("SSH_AUTH_SOCK")
	if socket == "" {
		return nil, nothing, fail(StepSignIn, nil, missing)
	}
	conn, err := (&net.Dialer{}).DialContext(ctx, "unix", socket)
	if err != nil {
		return nil, nothing, fail(StepSignIn, err, missing)
	}
	// An agent may wait for the user (a touch, a password): it stops with ctx.
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	done := func() {
		stop()
		conn.Close()
	}

	signers, err := agent.NewClient(conn).Signers()
	if err != nil {
		done()
		if ctx.Err() != nil {
			return nil, nothing, fail(StepSignIn, ctx.Err(), "The SSH agent did not answer in time.")
		}
		return nil, nothing, fail(StepSignIn, err, "The SSH agent did not give its keys. Unlock it and try again.")
	}
	if len(signers) == 0 {
		done()
		return nil, nothing, fail(StepSignIn, ErrAuthFailed, "The SSH agent holds no key. Add one with ssh-add, or use a key file.")
	}

	return []ssh.AuthMethod{ssh.PublicKeys(signers...)}, done, nil
}
