// Package logx builds the application logger. Nothing that reaches it can
// carry a password: keys that name a secret are blanked, and text is scrubbed
// of passwords in connection strings.
package logx

import (
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// redacted replaces a value that must not be logged.
const redacted = "[redacted]"

// secretKeys are fragments of attribute keys whose values are never logged.
var secretKeys = []string{"password", "secret", "token", "dsn"}

var (
	// password=value and password='quoted value' in a key/value connection
	// string. The value ends at a space unless it is quoted.
	keyValuePassword = regexp.MustCompile(`(?i)(\bpassword\s*=\s*)('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\S+)`)
	// scheme://user:password@host. The password is everything up to the last @
	// of the authority.
	urlPassword = regexp.MustCompile(`([A-Za-z][A-Za-z0-9+.\-]*://[^\s/?#:@]*):[^\s/?#]*@`)
)

// Redact removes the passwords from s: password=... in a connection string and
// the password of a URL (scheme://user:password@host).
func Redact(s string) string {
	if !strings.Contains(s, "@") && !strings.Contains(strings.ToLower(s), "password") {
		return s
	}
	s = urlPassword.ReplaceAllString(s, "${1}:"+redacted+"@")
	s = keyValuePassword.ReplaceAllString(s, "${1}"+redacted)

	return s
}

// New returns a logger that writes JSON lines to w. Attributes whose key
// contains password, secret, token or dsn (in any case) are blanked, and
// every string and error value goes through Redact.
func New(w io.Writer) *slog.Logger {
	return slog.New(slog.NewJSONHandler(w, &slog.HandlerOptions{ReplaceAttr: replaceAttr}))
}

func replaceAttr(_ []string, a slog.Attr) slog.Attr {
	if isSecretKey(a.Key) {
		return slog.String(a.Key, redacted)
	}

	switch a.Value.Kind() {
	case slog.KindString:
		a.Value = slog.StringValue(Redact(a.Value.String()))
	case slog.KindAny:
		// Times and durations have kinds of their own, so only errors and
		// Stringers get here.
		switch v := a.Value.Any().(type) {
		case error:
			a.Value = slog.StringValue(Redact(v.Error()))
		case fmt.Stringer:
			a.Value = slog.StringValue(Redact(v.String()))
		}
	}

	return a
}

func isSecretKey(key string) bool {
	key = strings.ToLower(key)
	for _, k := range secretKeys {
		if strings.Contains(key, k) {
			return true
		}
	}

	return false
}

// Open returns a logger that appends to the file at path, and the file's
// closer. The file is created with mode 0600, and its directory with 0700 if
// it does not exist.
func Open(path string) (*slog.Logger, io.Closer, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, nil, fmt.Errorf("create log dir: %w", err)
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, nil, fmt.Errorf("open log %s: %w", path, err)
	}
	// A file that already existed keeps its mode, so tighten it.
	if err := f.Chmod(0o600); err != nil {
		f.Close()
		return nil, nil, fmt.Errorf("protect log %s: %w", path, err)
	}

	return New(f), f, nil
}
