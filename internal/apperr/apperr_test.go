package apperr

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"pureSQL/internal/model"
	"pureSQL/internal/secrets"
	"pureSQL/internal/sshtunnel"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func pg(code string) error {
	return &pgconn.PgError{Severity: "ERROR", Code: code, Message: "message for " + code}
}

// connectFailure stands in for pgconn.ConnectError, whose cause cannot be set
// from outside the package: it wraps the same way, with Unwrap.
type connectFailure struct{ err error }

func (e *connectFailure) Error() string {
	return "failed to connect to `user=u database=d`: " + e.err.Error()
}
func (e *connectFailure) Unwrap() error { return e.err }

func TestFromMapsEveryRow(t *testing.T) {
	tests := []struct {
		name      string
		err       error
		code      string
		retryable bool
	}{
		// SQLSTATE.
		{"invalid password", pg("28P01"), CodeAuthFailed, false},
		{"invalid authorization", pg("28000"), CodeAuthFailed, false},
		{"connection exception class 08", pg("08006"), CodeConnRefused, true},
		{"connection failure 08001", pg("08001"), CodeConnRefused, true},
		{"too many connections", pg("53300"), CodeConnRefused, true},
		{"cannot connect now", pg("57P03"), CodeConnRefused, true},
		{"invalid catalog name", pg("3D000"), CodeNotFound, false},
		{"insufficient privilege", pg("42501"), CodePermissionDenied, false},
		{"undefined table", pg("42P01"), CodeNotFound, false},
		{"query canceled", pg("57014"), CodeCancelled, false},
		{"data exception class 22", pg("22012"), CodeValidation, false},
		{"invalid text representation", pg("22P02"), CodeValidation, false},
		{"syntax error", pg("42601"), CodeValidation, false},
		{"other SQLSTATE", pg("23505"), CodeInternal, false},

		// Sentinels.
		{"secret not found", secrets.ErrNotFound, CodePasswordRequired, false},
		{"password required", model.ErrPasswordRequired, CodePasswordRequired, false},
		{"password needed again", &model.PasswordNeededError{Msg: "the address changed"}, CodePasswordRequired, false},
		{"connection not found", model.ErrConnectionNotFound, CodeNotFound, false},
		{"no rows", sql.ErrNoRows, CodeNotFound, false},
		{"unavailable", model.ErrUnavailable, CodeInternal, false},
		{"validation error", &model.ValidationError{Msg: "bad ssl mode"}, CodeValidation, false},
		{"real ssl mode validation", func() error { _, err := model.ResolveSSLMode("bogus", "h"); return err }(), CodeValidation, false},

		// Context.
		{"canceled", context.Canceled, CodeCancelled, false},
		{"deadline", context.DeadlineExceeded, CodeConnRefused, true},

		// Network.
		{"op error", &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("no route")}, CodeConnRefused, true},
		{"econnrefused", syscall.ECONNREFUSED, CodeConnRefused, true},
		{"dial refused", &net.OpError{Op: "dial", Err: os.NewSyscallError("connect", syscall.ECONNREFUSED)}, CodeConnRefused, true},

		// TLS.
		{"unknown authority", x509.UnknownAuthorityError{}, CodeTLS, false},
		{"certificate invalid", x509.CertificateInvalidError{Cert: &x509.Certificate{}, Reason: x509.Expired}, CodeTLS, false},
		{"hostname", x509.HostnameError{Certificate: &x509.Certificate{}, Host: "h"}, CodeTLS, false},
		{"verification", &tls.CertificateVerificationError{Err: x509.UnknownAuthorityError{}}, CodeTLS, false},
		{"record header", tls.RecordHeaderError{Msg: "first record does not look like a TLS handshake"}, CodeTLS, false},
		{"server refused TLS", errors.New("tls error: server refused TLS connection"), CodeTLS, false},

		// Anything else.
		{"plain", errors.New("something broke"), CodeInternal, false},
		{"no active connection", errors.New("no active connection"), CodeInternal, false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := From(tc.err)
			if got == nil {
				t.Fatal("From returned nil")
			}
			if got.Code != tc.code || got.Retryable != tc.retryable {
				t.Errorf("From = {%s, retryable %v}, want {%s, retryable %v}", got.Code, got.Retryable, tc.code, tc.retryable)
			}
			// The one message that is rewritten, see TestFromServerRefusedTLSSaysWhatToChange.
			if got.Message != tc.err.Error() && !strings.Contains(tc.err.Error(), serverRefusedTLS) {
				t.Errorf("Message = %q, want the original %q", got.Message, tc.err.Error())
			}
			if got.Error() != got.Message {
				t.Errorf("Error() = %q, want Message %q", got.Error(), got.Message)
			}
			if !errors.Is(got, tc.err) && !errors.As(tc.err, new(*model.ValidationError)) {
				t.Errorf("the original error is not reachable with errors.Is")
			}
		})
	}
}

func TestFromMapsTheTunnel(t *testing.T) {
	unknown := &sshtunnel.UnknownHostError{Address: "h:22", KeyType: "ssh-ed25519", Fingerprint: "SHA256:x"}
	changed := &sshtunnel.ChangedHostError{Address: "h:22", File: "/f", Line: 3}
	for _, tc := range []struct {
		step      sshtunnel.Step
		cause     error
		code      string
		retryable bool
	}{
		{sshtunnel.StepHostKey, unknown, CodeSSHHostUnknown, false},
		{sshtunnel.StepHostKey, changed, CodeSSHHostChanged, false},
		{sshtunnel.StepHostKey, errors.New("unreadable"), CodeSSHFailed, false},
		{sshtunnel.StepSignIn, sshtunnel.ErrSecretRequired, CodeSSHSecretRequired, false},
		{sshtunnel.StepSignIn, sshtunnel.ErrAuthFailed, CodeSSHAuthFailed, false},
		{sshtunnel.StepSignIn, nil, CodeSSHFailed, false},
		{sshtunnel.StepReach, context.Canceled, CodeCancelled, false},
		{sshtunnel.StepReach, context.DeadlineExceeded, CodeSSHFailed, true},
		{sshtunnel.StepReach, syscall.ECONNREFUSED, CodeSSHFailed, true},
		{sshtunnel.StepForward, errors.New("no"), CodeSSHFailed, true},
	} {
		err := &sshtunnel.Error{Step: tc.step, Msg: "what to do", Err: tc.cause}
		// As it comes from a pool that reconnects: wrapped by the driver.
		got := From(&connectFailure{fmt.Errorf("dial error: %w", err)})
		if got.Code != tc.code || got.Retryable != tc.retryable || got.Message != "what to do" {
			t.Errorf("%s, %v: got %+v, want %s", tc.step, tc.cause, got, tc.code)
		}
		if (got.SSHHost != nil) != (tc.code == CodeSSHHostUnknown) {
			t.Errorf("%s, %v: SSHHost = %v", tc.step, tc.cause, got.SSHHost)
		}
	}

	wire := format(&sshtunnel.Error{Step: sshtunnel.StepHostKey, Msg: "m", Err: unknown}, true)
	if want := `"sshHost":{"address":"h:22","keyType":"ssh-ed25519","fingerprint":"SHA256:x"}`; !strings.Contains(wire, want) {
		t.Errorf("wire = %s, want %s", wire, want)
	}
}

func TestFromFollowsWrapping(t *testing.T) {
	tests := []struct {
		name string
		err  error
		code string
	}{
		{"fmt wrap of SQLSTATE", fmt.Errorf("list tables: %w", pg("28P01")), CodeAuthFailed},
		{"double wrap", fmt.Errorf("a: %w", fmt.Errorf("b: %w", pg("3D000"))), CodeNotFound},
		{"connect error around PgError", &connectFailure{pg("28P01")}, CodeAuthFailed},
		{"connect error around dial error", &connectFailure{&net.OpError{Op: "dial", Err: syscall.ECONNREFUSED}}, CodeConnRefused},
		{"connect error around TLS", &connectFailure{errors.New("tls error: server refused TLS connection")}, CodeTLS},
		{"joined", errors.Join(errors.New("first"), fmt.Errorf("x: %w", model.ErrConnectionNotFound)), CodeNotFound},
		{"unavailable with cause", fmt.Errorf("%w: %w", model.ErrUnavailable, errors.New("disk full")), CodeInternal},
		{"password required wrapped", fmt.Errorf("%w", model.ErrPasswordRequired), CodePasswordRequired},
		{"cancelled in the middle of a connect", &connectFailure{&net.OpError{Op: "dial", Err: context.Canceled}}, CodeCancelled},
		{"wrapped deadline", fmt.Errorf("query: %w", context.DeadlineExceeded), CodeConnRefused},
		{"tls error around op error", fmt.Errorf("%w", &net.OpError{Op: "read", Err: tls.RecordHeaderError{Msg: "x"}}), CodeTLS},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := From(tc.err)
			if got.Code != tc.code {
				t.Errorf("code = %s, want %s (message %q)", got.Code, tc.code, got.Message)
			}
			// The one message that is rewritten, see TestFromServerRefusedTLSSaysWhatToChange.
			if got.Message != tc.err.Error() && !strings.Contains(tc.err.Error(), serverRefusedTLS) {
				t.Errorf("Message = %q, want the original %q", got.Message, tc.err.Error())
			}
		})
	}
}

func TestFromNil(t *testing.T) {
	if got := From(nil); got != nil {
		t.Fatalf("From(nil) = %v, want nil", got)
	}
	if got := Wrap(CodeInternal, nil); got != nil {
		t.Fatalf("Wrap(nil) = %v, want nil", got)
	}
}

func TestFromPassesAnErrorThrough(t *testing.T) {
	orig := &Error{Code: CodeValidation, Message: "m", Detail: "d", Retryable: true}

	if got := From(orig); got != orig {
		t.Errorf("From did not return the same *Error: %+v", got)
	}
	wrapped := fmt.Errorf("outer: %w", orig)
	if got := From(wrapped); got != orig {
		t.Errorf("From of a wrapped *Error = %+v, want the inner one unchanged", got)
	}
	// Whatever is below it does not change the code.
	inner := &Error{Code: CodeNotFound, Message: "gone", cause: context.Canceled}
	if got := From(inner); got.Code != CodeNotFound {
		t.Errorf("code = %s, want NOT_FOUND", got.Code)
	}
}

func TestNewAndWrap(t *testing.T) {
	e := New(CodeNotFound, "no such job")
	if e.Code != CodeNotFound || e.Message != "no such job" || e.Error() != "no such job" {
		t.Errorf("New = %+v", e)
	}

	cause := errors.New("boom")
	w := Wrap(CodeInternal, cause)
	if w.Code != CodeInternal || w.Message != "boom" || !errors.Is(w, cause) {
		t.Errorf("Wrap = %+v", w)
	}
}

func TestDetailIsRedacted(t *testing.T) {
	err := &pgconn.PgError{Code: "23505", Message: "m", Detail: "Key (a)=(1) conflicts; host=h password=hunter2 dbname=d"}

	got := From(fmt.Errorf("insert: %w", err))
	if strings.Contains(got.Detail, "hunter2") {
		t.Errorf("Detail leaks the password: %q", got.Detail)
	}
	if !strings.Contains(got.Detail, "Key (a)=(1)") {
		t.Errorf("Detail lost its text: %q", got.Detail)
	}
}

func TestMessageIsRedacted(t *testing.T) {
	got := From(errors.New("cannot parse postgres://u:hunter2@h:5432/db"))
	if strings.Contains(got.Message, "hunter2") {
		t.Errorf("Message leaks the password: %q", got.Message)
	}
}

func TestFormat(t *testing.T) {
	err := fmt.Errorf("list: %w", pg("28P01"))

	t.Run("message", func(t *testing.T) {
		got := format(err, false)
		if got != err.Error() {
			t.Errorf("format = %q, want %q", got, err.Error())
		}
	})

	t.Run("json", func(t *testing.T) {
		var e Error
		if jsonErr := json.Unmarshal([]byte(format(err, true)), &e); jsonErr != nil {
			t.Fatalf("not JSON: %v", jsonErr)
		}
		if e.Code != CodeAuthFailed || e.Message != err.Error() {
			t.Errorf("decoded %+v", e)
		}
	})

	t.Run("json keys", func(t *testing.T) {
		var m map[string]any
		if jsonErr := json.Unmarshal([]byte(format(New(CodeInternal, "x"), true)), &m); jsonErr != nil {
			t.Fatal(jsonErr)
		}
		for _, k := range []string{"code", "message", "retryable"} {
			if _, ok := m[k]; !ok {
				t.Errorf("key %q missing in %v", k, m)
			}
		}
	})

	t.Run("exported switch", func(t *testing.T) {
		want := format(err, WireJSON)
		if got := Format(err); got != want {
			t.Errorf("Format = %v, want %v", got, want)
		}
		if _, ok := Format(err).(string); !ok {
			t.Errorf("Format must return a string, got %T", Format(err))
		}
	})
}

func TestWireJSONIsOn(t *testing.T) {
	// The frontend parses the JSON (src/api/errors.ts). Turning this off sends
	// the plain message again, which the frontend still accepts.
	if !WireJSON {
		t.Fatal("WireJSON is off: the frontend would not get the error code")
	}

	e := Format(fmt.Errorf("list: %w", pg("28P01")))
	s, ok := e.(string)
	if !ok {
		t.Fatalf("Format must return a string, got %T", e)
	}
	var got Error
	if err := json.Unmarshal([]byte(s), &got); err != nil {
		t.Fatalf("Format is not JSON: %q", s)
	}
	if got.Code != CodeAuthFailed || got.Message != fmt.Errorf("list: %w", pg("28P01")).Error() {
		t.Errorf("decoded %+v", got)
	}
}

// The exact strings the frontend receives. frontend/src/api/errors.test.ts
// holds the same literals: change both together, or the field names drift.
func TestWireFormatLiterals(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want string
	}{
		{
			"code and message only",
			New(CodeAuthFailed, "password authentication failed for user \"u\""),
			`{"code":"AUTH_FAILED","message":"password authentication failed for user \"u\"","retryable":false}`,
		},
		{
			"with detail, retryable",
			&Error{Code: CodeConnRefused, Message: "connection refused", Detail: "is the server running?", Retryable: true},
			`{"code":"CONN_REFUSED","message":"connection refused","detail":"is the server running?","retryable":true}`,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := format(tc.err, true); got != tc.want {
				t.Errorf("format = %s\nwant     %s", got, tc.want)
			}
		})
	}
}

// The real errors, from a real server. Skipped without PURESQL_TEST_PORT.

func serverConn(t *testing.T) model.Connection {
	t.Helper()
	port, err := strconv.Atoi(os.Getenv("PURESQL_TEST_PORT"))
	if err != nil {
		t.Skip("PURESQL_TEST_PORT not set")
	}
	host := os.Getenv("PURESQL_TEST_HOST")
	if host == "" {
		host = "127.0.0.1"
	}
	user := os.Getenv("PURESQL_TEST_USER")
	if user == "" {
		user = "postgres"
	}

	return model.Connection{Host: host, Port: port, Username: user, Password: os.Getenv("PURESQL_TEST_PASSWORD"), SSLMode: model.SSLDisable}
}

func connect(t *testing.T, c model.Connection) error {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	conn, err := pgx.Connect(ctx, c.GetDSN())
	if err == nil {
		conn.Close(ctx)
	}

	return err
}

func TestRealErrors(t *testing.T) {
	server := serverConn(t)

	t.Run("wrong password", func(t *testing.T) {
		c := server
		c.Password += "-wrong"
		err := connect(t, c)
		var ce *pgconn.ConnectError
		if !errors.As(err, &ce) {
			t.Fatalf("expected a ConnectError, got %T: %v", err, err)
		}
		got := From(err)
		if got.Code != CodeAuthFailed {
			t.Errorf("code = %s, want AUTH_FAILED (%v)", got.Code, err)
		}
		if got.Message != err.Error() {
			t.Errorf("message changed: %q vs %q", got.Message, err.Error())
		}
	})

	t.Run("unknown database", func(t *testing.T) {
		c := server
		c.Database = "puresql_no_such_database_" + strconv.FormatInt(time.Now().UnixNano(), 36)
		err := connect(t, c)
		if got := From(err); got.Code != CodeNotFound {
			t.Errorf("code = %s, want NOT_FOUND (%v)", got.Code, err)
		}
	})

	t.Run("syntax error", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		conn, err := pgx.Connect(ctx, server.GetDSN())
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close(ctx)

		_, err = conn.Exec(ctx, "SELEC 1")
		if got := From(err); got.Code != CodeValidation {
			t.Errorf("code = %s, want VALIDATION (%v)", got.Code, err)
		}
		_, err = conn.Exec(ctx, "SELECT * FROM puresql_no_such_table")
		if got := From(err); got.Code != CodeNotFound {
			t.Errorf("code = %s, want NOT_FOUND (%v)", got.Code, err)
		}
		_, err = conn.Exec(ctx, "SELECT 1/0")
		if got := From(err); got.Code != CodeValidation {
			t.Errorf("code = %s, want VALIDATION (%v)", got.Code, err)
		}
	})

	t.Run("statement cancelled by the server", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		conn, err := pgx.Connect(ctx, server.GetDSN())
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close(ctx)

		if _, err := conn.Exec(ctx, "SET statement_timeout = 50"); err != nil {
			t.Fatal(err)
		}
		_, err = conn.Exec(ctx, "SELECT pg_sleep(5)")
		if got := From(err); got.Code != CodeCancelled {
			t.Errorf("code = %s, want CANCELLED (%v)", got.Code, err)
		}
	})

	t.Run("context cancelled by the client", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		conn, err := pgx.Connect(ctx, server.GetDSN())
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close(context.Background())

		time.AfterFunc(50*time.Millisecond, cancel)
		_, err = conn.Exec(ctx, "SELECT pg_sleep(5)")
		if got := From(err); got.Code != CodeCancelled {
			t.Errorf("code = %s, want CANCELLED (%v)", got.Code, err)
		}
	})

	t.Run("server refuses TLS", func(t *testing.T) {
		// A server without TLS support answers N to the SSL request.
		c := server
		c.SSLMode = model.SSLRequire
		err := connect(t, c)
		if err == nil {
			t.Skip("the test server supports TLS")
		}
		if got := From(err); got.Code != CodeTLS {
			t.Errorf("code = %s, want TLS (%v)", got.Code, err)
		}
	})
}

func TestRealRefusedConnection(t *testing.T) {
	// Needs no server: nothing listens on a port that was just closed.
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Skip("cannot listen: ", err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()

	c := model.Connection{Host: "127.0.0.1", Port: port, Username: "u", SSLMode: model.SSLDisable}
	err = connect(t, c)
	got := From(err)
	if got.Code != CodeConnRefused || !got.Retryable {
		t.Errorf("From = %+v for %v", got, err)
	}
}

func TestFromServerRefusedTLSSaysWhatToChange(t *testing.T) {
	raw := errors.New("failed to connect to `host=localhost user=app database=db`: tls error: server refused TLS connection")

	got := From(raw)

	if got.Code != CodeTLS {
		t.Fatalf("Code = %q, want %q", got.Code, CodeTLS)
	}
	for _, want := range []string{"does not accept encrypted connections", "SSL mode", "Prefer encryption"} {
		if !strings.Contains(got.Message, want) {
			t.Errorf("Message = %q, want it to contain %q", got.Message, want)
		}
	}
	if strings.Contains(got.Message, "host=") {
		t.Errorf("Message = %q, must not repeat the connection string", got.Message)
	}
	if !errors.Is(got, raw) {
		t.Error("the original error is lost: errors.Is(got, raw) = false")
	}

	// Other TLS errors keep their own text.
	other := From(x509.UnknownAuthorityError{})
	if other.Code != CodeTLS || strings.Contains(other.Message, "Prefer encryption") {
		t.Errorf("unknown authority = %q (%s), want its own text", other.Message, other.Code)
	}
}
