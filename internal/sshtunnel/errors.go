package sshtunnel

import (
	"context"
	"errors"
	"fmt"
)

// Step is where opening a tunnel stopped.
type Step string

const (
	StepReach   Step = "reach"    // find the SSH server and speak SSH with it
	StepHostKey Step = "host key" // check that it is the server it should be
	StepSignIn  Step = "sign-in"
	StepForward Step = "forward" // reach the database from the SSH server
)

// Error says which step failed. Its text is written here for the user: it never
// holds a secret, the contents of a key, or text the server sent. The cause is
// for errors.Is and errors.As.
type Error struct {
	Step Step
	Msg  string
	Err  error
}

func (e *Error) Error() string { return e.Msg }
func (e *Error) Unwrap() error { return e.Err }

var (
	// ErrAuthFailed: the server refused the agent's keys, the key or the
	// password, or the passphrase does not open the key.
	ErrAuthFailed = errors.New("ssh sign-in refused")
	// ErrSecretRequired: signing in needs a password or a passphrase that is not
	// known. Nothing was sent.
	ErrSecretRequired = errors.New("ssh secret required")

	errClosed     = errors.New("the ssh tunnel is closed")
	errNoHostKeys = errors.New("no host key store")
)

// UnknownHostError: no known_hosts file has a key for this server. The user
// compares the fingerprint, and HostKeys.Trust saves the key.
type UnknownHostError struct {
	Address     string // host:port
	KeyType     string // for example ssh-ed25519
	Fingerprint string // SHA256:...
}

func (e *UnknownHostError) Error() string {
	return fmt.Sprintf("First connection to %s. Check its fingerprint: %s", e.Address, e.Fingerprint)
}

// ChangedHostError: the server showed another key than the one in File, or a key
// that File revokes. There is no way around it in the application: the user
// edits the file.
type ChangedHostError struct {
	Address string
	File    string
	Line    int
	Revoked bool
}

func (e *ChangedHostError) Error() string {
	if e.Revoked {
		return fmt.Sprintf("The key of %s is marked as revoked in %s, line %d. pureSQL does not connect to it.", e.Address, e.File, e.Line)
	}
	return fmt.Sprintf("The key of %s is not the one in %s, line %d. Someone may be intercepting the connection, or the server was reinstalled. Nothing was sent. If its administrator confirms the new key, remove that line and connect again.", e.Address, e.File, e.Line)
}

func fail(step Step, err error, format string, args ...any) *Error {
	return &Error{Step: step, Msg: fmt.Sprintf(format, args...), Err: err}
}

// stopped is the error of a step that the context ended.
func stopped(step Step, address string, err error) *Error {
	if errors.Is(err, context.Canceled) {
		return fail(step, err, "Connecting to %s was cancelled.", address)
	}
	if step == StepForward {
		return fail(step, err, "%s did not answer the SSH server in time. Check the host and the port of the database.", address)
	}
	return fail(step, err, "The SSH server %s did not answer in time.", address)
}
