// Package apperr is the error type the frontend receives. Every bound method
// returns an *Error, so that the frontend can react to a code and does not
// have to read a message. From is the only place that decides which code an
// error gets.
package apperr

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"errors"
	"net"
	"strings"
	"syscall"

	"pureSQL/internal/logx"
	"pureSQL/internal/model"
	"pureSQL/internal/secrets"
	"pureSQL/internal/sshtunnel"

	"github.com/jackc/pgx/v5/pgconn"
)

// Codes of an Error.
const (
	CodeConnRefused = "CONN_REFUSED"
	CodeAuthFailed  = "AUTH_FAILED"
	// CodePasswordRequired: the password is not known (not saved, or the session
	// it was typed in has ended). Ask for it and call Connect; this is not a
	// wrong password, which is AUTH_FAILED.
	CodePasswordRequired = "PASSWORD_REQUIRED"
	CodeTLS              = "TLS"
	CodeNotFound         = "NOT_FOUND"
	CodeCancelled        = "CANCELLED"
	CodeValidation       = "VALIDATION"
	CodeInternal         = "INTERNAL"
	// CodeBusy: the SQL tab is running something already. Retry when it ends.
	CodeBusy = "BUSY"
	// CodeConfirmRequired: the script changes or removes data in bulk (an UPDATE
	// or DELETE without WHERE, TRUNCATE, DROP). Nothing ran. Ask the user, and
	// run again with Confirmed set. The detail says which statements.
	CodeConfirmRequired = "CONFIRM_REQUIRED"
	// CodeConfirmProduction: like CodeConfirmRequired, for a script that writes
	// on a connection marked as production.
	CodeConfirmProduction = "CONFIRM_PRODUCTION"
	// CodePermissionDenied: the role may not read this (SQLSTATE 42501).
	CodePermissionDenied = "PERMISSION_DENIED"
	// CodeSSHHostUnknown: the SSH server is not known yet. SSHHost has its
	// fingerprint. Ask the user to check it, call TrustSSHHost, and try again.
	CodeSSHHostUnknown = "SSH_HOST_UNKNOWN"
	// CodeSSHHostChanged: the SSH server showed another key than the known one.
	// Refused: the message names the file and line to edit.
	CodeSSHHostChanged = "SSH_HOST_CHANGED"
	CodeSSHAuthFailed  = "SSH_AUTH_FAILED"
	// CodeSSHSecretRequired: like CodePasswordRequired, for the SSH password or
	// the passphrase of the key.
	CodeSSHSecretRequired = "SSH_SECRET_REQUIRED"
	// CodeSSHFailed: any other failure of the tunnel; the message says which.
	CodeSSHFailed = "SSH_FAILED"
	// CodeConflict: a row the user changed is not as they saw it. Nothing was
	// written.
	CodeConflict = "CONFLICT"
)

// WireJSON selects what the frontend receives for an error. Wails sends the
// formatted error as the message of a JavaScript Error, which only keeps a
// string, so false sends Message and true sends the JSON encoding of the
// Error: {"code":"...","message":"...","detail":"...","retryable":false}, with
// detail left out when empty. The frontend parses it in src/api/errors.ts
// (toAppError), so every error it shows goes through that function.
const WireJSON = true

// Error is an error with a code the frontend can act on.
type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	// Detail is the detail the server gave, with passwords removed.
	Detail string `json:"detail,omitempty"`
	// Retryable is true when trying again later may succeed.
	Retryable bool `json:"retryable"`
	// SSHHost comes with CodeSSHHostUnknown only.
	SSHHost *SSHHost `json:"sshHost,omitempty"`

	cause error
}

// SSHHost is a server the user is asked to trust.
type SSHHost struct {
	Address     string `json:"address"` // host:port
	KeyType     string `json:"keyType"`
	Fingerprint string `json:"fingerprint"`
}

// Error returns the message shown to the user.
func (e *Error) Error() string { return e.Message }

// Unwrap returns the error this one describes, if any.
func (e *Error) Unwrap() error { return e.cause }

// New returns an Error with a code and a message.
func New(code, message string) *Error {
	return &Error{Code: code, Message: message}
}

// Wrap returns an Error with the given code whose message is that of err. It
// returns nil for a nil err.
func Wrap(code string, err error) *Error {
	if err == nil {
		return nil
	}

	return &Error{Code: code, Message: logx.Redact(err.Error()), cause: err}
}

// From returns err as an *Error. An *Error anywhere in the chain is returned
// unchanged, nil gives nil, and anything else is classified here. The message
// is the original text of the error, except for a server that refused TLS and for
// a tunnel, whose messages say what to change (the original stays reachable as
// the cause).
func From(err error) *Error {
	if err == nil {
		return nil
	}

	var ae *Error
	if errors.As(err, &ae) {
		return ae
	}

	e := Wrap(CodeInternal, err)
	classify(err, e)

	return e
}

// classify sets the code of e, and the retry flag and detail that go with it.
func classify(err error, e *Error) {
	var tunnel *sshtunnel.Error
	if errors.As(err, &tunnel) {
		classifySSH(tunnel, e)
		return
	}
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		e.Detail = logx.Redact(pg.Detail)
		e.Code, e.Retryable = fromSQLState(pg.Code)
		return
	}

	switch {
	case errors.Is(err, secrets.ErrNotFound), errors.Is(err, model.ErrPasswordRequired), isPasswordNeeded(err):
		e.Code = CodePasswordRequired
	case isTLS(err):
		e.Code = CodeTLS
		if strings.Contains(err.Error(), serverRefusedTLS) {
			// The raw text ("tls error: server refused TLS connection") does
			// not say what to change, and the user can. The cause keeps it.
			e.Message = "The server does not accept encrypted connections. In Advanced, set the SSL mode to Prefer encryption (or No encryption) and try again."
		}
	case errors.Is(err, model.ErrConnectionNotFound), errors.Is(err, sql.ErrNoRows):
		e.Code = CodeNotFound
	case errors.Is(err, context.Canceled):
		e.Code = CodeCancelled
	case errors.Is(err, context.DeadlineExceeded), isNetwork(err):
		e.Code, e.Retryable = CodeConnRefused, true
	case isValidation(err):
		e.Code = CodeValidation
	default:
		// Includes model.ErrUnavailable.
		e.Code = CodeInternal
	}
}

// classifySSH sets the code of an error of the SSH tunnel. The message is the
// tunnel's own, without what the database driver wraps around it.
func classifySSH(err *sshtunnel.Error, e *Error) {
	e.Message = logx.Redact(err.Error())

	var unknown *sshtunnel.UnknownHostError
	var changed *sshtunnel.ChangedHostError
	switch {
	case errors.As(err, &unknown):
		e.Code = CodeSSHHostUnknown
		e.SSHHost = &SSHHost{Address: unknown.Address, KeyType: unknown.KeyType, Fingerprint: unknown.Fingerprint}
	case errors.As(err, &changed):
		e.Code = CodeSSHHostChanged
	case errors.Is(err, sshtunnel.ErrSecretRequired):
		e.Code = CodeSSHSecretRequired
	case errors.Is(err, sshtunnel.ErrAuthFailed):
		e.Code = CodeSSHAuthFailed
	case errors.Is(err, context.Canceled):
		e.Code = CodeCancelled
	default:
		e.Code = CodeSSHFailed
		e.Retryable = err.Step == sshtunnel.StepReach || err.Step == sshtunnel.StepForward
	}
}

// fromSQLState maps a PostgreSQL error code to a code and whether to retry.
func fromSQLState(state string) (code string, retryable bool) {
	switch {
	case state == "28P01", state == "28000":
		return CodeAuthFailed, false
	case strings.HasPrefix(state, "08"), state == "53300", state == "57P03":
		// Connection exceptions, too many connections, starting up.
		return CodeConnRefused, true
	case state == "3D000", state == "42P01":
		return CodeNotFound, false
	case state == "42501":
		return CodePermissionDenied, false
	case state == "57014":
		return CodeCancelled, false
	case strings.HasPrefix(state, "22"), state == "42601":
		return CodeValidation, false
	default:
		return CodeInternal, false
	}
}

// serverRefusedTLS is what the driver says when the server answers its request
// for TLS with "no": the server has no TLS, and the connection asked for it.
const serverRefusedTLS = "server refused TLS"

func isTLS(err error) bool {
	var (
		unknownAuthority x509.UnknownAuthorityError
		invalid          x509.CertificateInvalidError
		hostname         x509.HostnameError
		systemRoots      x509.SystemRootsError
		insecureAlg      x509.InsecureAlgorithmError
		verification     *tls.CertificateVerificationError
		recordHeader     tls.RecordHeaderError
		alert            tls.AlertError
	)

	return errors.As(err, &unknownAuthority) ||
		errors.As(err, &invalid) ||
		errors.As(err, &hostname) ||
		errors.As(err, &systemRoots) ||
		errors.As(err, &insecureAlg) ||
		errors.As(err, &verification) ||
		errors.As(err, &recordHeader) ||
		errors.As(err, &alert) ||
		strings.Contains(err.Error(), serverRefusedTLS) ||
		// The system verifier of macOS and Windows returns errors of its own
		// that are not one of the types above, but all start with "x509:".
		strings.Contains(err.Error(), "x509:")
}

func isNetwork(err error) bool {
	var op *net.OpError
	return errors.Is(err, syscall.ECONNREFUSED) || errors.As(err, &op)
}

func isPasswordNeeded(err error) bool {
	var needed *model.PasswordNeededError
	return errors.As(err, &needed)
}

func isValidation(err error) bool {
	var ve *model.ValidationError
	return errors.As(err, &ve)
}

// Format is the Wails ErrorFormatter. The value it returns is what the
// frontend gets as the message of its Error.
func Format(err error) any {
	return format(err, WireJSON)
}

func format(err error, wireJSON bool) string {
	e := From(err)
	if e == nil {
		return ""
	}
	if !wireJSON {
		return e.Message
	}

	data, jsonErr := json.Marshal(e)
	if jsonErr != nil {
		return e.Message
	}

	return string(data)
}
