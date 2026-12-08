package model

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestGetDSNRoundTrips(t *testing.T) {
	tests := map[string]struct {
		conn     Connection
		database string
		sslmode  string
	}{
		"plain": {
			conn:     Connection{Username: "postgres", Password: "postgres", Host: "localhost", Port: 5432},
			database: "postgres", sslmode: "prefer",
		},
		"reserved characters": {
			conn:     Connection{Username: "us@r:name", Password: "p@ss:w/rd?#% x", Host: "db.example.com", Port: 6543},
			database: "postgres", sslmode: "require",
		},
		"IPv6 host": {
			conn:     Connection{Username: "postgres", Password: "secret", Host: "::1", Port: 5432},
			database: "postgres", sslmode: "prefer",
		},
		"bracketed IPv6 host": {
			conn:     Connection{Username: "postgres", Password: "secret", Host: "[::1]", Port: 5432},
			database: "postgres", sslmode: "prefer",
		},
		"database and mode": {
			conn:     Connection{Username: "u", Password: "p", Host: "db.example.com", Port: 5432, Database: "shopping_db", SSLMode: "disable"},
			database: "shopping_db", sslmode: "disable",
		},
		"odd database name": {
			conn:     Connection{Username: "u", Password: "p", Host: "10.0.0.5", Port: 5432, Database: "my db/2?x#y%", SSLMode: "prefer"},
			database: "my db/2?x#y%", sslmode: "prefer",
		},
	}

	for name, tc := range tests {
		t.Run(name, func(t *testing.T) {
			want := tc.conn
			got, err := pgx.ParseConfig(want.GetDSN())
			if err != nil {
				t.Fatalf("%q: %v", want.GetDSN(), err)
			}
			if got.User != want.Username || got.Password != want.Password {
				t.Errorf("credentials = %q / %q, want %q / %q", got.User, got.Password, want.Username, want.Password)
			}
			if got.Host != strings.Trim(want.Host, "[]") || int(got.Port) != want.Port {
				t.Errorf("address = %s port %d, want %s port %d", got.Host, got.Port, want.Host, want.Port)
			}
			if got.Database != tc.database {
				t.Errorf("database = %q, want %q", got.Database, tc.database)
			}
			// pgx turns prefer into a TLS config plus a plaintext fallback,
			// disable into no TLS and require into a TLS config without fallback.
			switch tc.sslmode {
			case "disable":
				if got.TLSConfig != nil {
					t.Error("disable: TLS configured")
				}
			case "prefer":
				if got.TLSConfig == nil || len(got.Fallbacks) == 0 {
					t.Errorf("prefer: TLS = %v, fallbacks = %d, want TLS with a plaintext fallback", got.TLSConfig, len(got.Fallbacks))
				}
			case "require":
				if got.TLSConfig == nil || len(got.Fallbacks) != 0 {
					t.Errorf("require: TLS = %v, fallbacks = %d, want TLS without fallback", got.TLSConfig, len(got.Fallbacks))
				}
			}
			if !strings.Contains(want.GetDSN(), "sslmode="+tc.sslmode) {
				t.Errorf("DSN %q lacks sslmode=%s", want.GetDSN(), tc.sslmode)
			}
		})
	}
}

func TestGetDSNUnixSocket(t *testing.T) {
	c := Connection{Username: "u", Password: "p@ss", Host: "/var/run/postgresql", Port: 5433, Database: "app"}

	got, err := pgx.ParseConfig(c.GetDSN())
	if err != nil {
		t.Fatalf("%q: %v", c.GetDSN(), err)
	}
	if got.Host != "/var/run/postgresql" || got.Port != 5433 || got.Database != "app" || got.Password != "p@ss" {
		t.Errorf("parsed %q port %d db %q password %q", got.Host, got.Port, got.Database, got.Password)
	}
}

func TestDSNFor(t *testing.T) {
	c := Connection{Username: "u", Password: "p", Host: "localhost", Port: 5432, Database: "main"}

	for database, want := range map[string]string{"other": "other", "": "postgres"} {
		got, err := pgx.ParseConfig(c.DSNFor(database))
		if err != nil || got.Database != want {
			t.Errorf("DSNFor(%q): database = %q, err = %v, want %q", database, got.Database, err, want)
		}
	}
	if got, _ := pgx.ParseConfig(c.GetDSN()); got.Database != "main" {
		t.Errorf("GetDSN changed: %q", got.Database)
	}
}

func TestEffectiveDatabase(t *testing.T) {
	if got := (Connection{}).EffectiveDatabase(); got != "postgres" {
		t.Errorf("empty = %q, want postgres", got)
	}
	if got := (Connection{Database: "shop"}).EffectiveDatabase(); got != "shop" {
		t.Errorf("set = %q, want shop", got)
	}
	if got := EffectiveDatabase(""); got != DefaultDatabase {
		t.Errorf("EffectiveDatabase(\"\") = %q", got)
	}
}

func TestResolveSSLMode(t *testing.T) {
	tests := []struct {
		name    string
		mode    string
		host    string
		want    string
		wantErr string // part of the error, empty for success
	}{
		{name: "auto, IPv4 loopback", host: "127.0.0.1", want: "prefer"},
		{name: "auto, other 127 address", host: "127.0.0.2", want: "prefer"},
		{name: "auto, IPv6 loopback", host: "::1", want: "prefer"},
		{name: "auto, bracketed IPv6 loopback", host: "[::1]", want: "prefer"},
		{name: "auto, localhost", host: "localhost", want: "prefer"},
		{name: "auto, LOCALHOST", host: "LOCALHOST", want: "prefer"},
		{name: "auto, unix socket", host: "/var/run/postgresql", want: "prefer"},
		{name: "auto, public hostname", host: "db.example.com", want: "require"},
		{name: "auto, private address", host: "10.0.0.5", want: "require"},
		{name: "auto, public IPv6", host: "2001:db8::1", want: "require"},
		{name: "auto, name that starts like localhost", host: "localhost.example.com", want: "require"},
		{name: "auto, empty host", host: "", want: "require"},
		{name: "disable stays", mode: "disable", host: "db.example.com", want: "disable"},
		{name: "prefer stays", mode: "prefer", host: "db.example.com", want: "prefer"},
		{name: "require stays on a local host", mode: "require", host: "localhost", want: "require"},
		{name: "verify-ca is refused", mode: "verify-ca", host: "localhost", wantErr: "root certificate"},
		{name: "verify-full is refused", mode: "verify-full", host: "localhost", wantErr: "root certificate"},
		{name: "invalid value", mode: "sometimes", host: "localhost", wantErr: "unknown ssl mode"},
		{name: "wrong case", mode: "Require", host: "localhost", wantErr: "unknown ssl mode"},
		{name: "allow is refused", mode: "allow", host: "localhost", wantErr: "unknown ssl mode"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ResolveSSLMode(tc.mode, tc.host)
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("err = %v, want one containing %q", err, tc.wantErr)
				}
				if got != "" {
					t.Errorf("mode = %q on error", got)
				}
				if (Connection{Host: tc.host, SSLMode: tc.mode}).Validate() == nil {
					t.Error("Validate accepted it")
				}
				return
			}
			if err != nil || got != tc.want {
				t.Errorf("= %q, %v, want %q", got, err, tc.want)
			}
			if err := (Connection{Host: tc.host, SSLMode: tc.mode}).Validate(); err != nil {
				t.Errorf("Validate: %v", err)
			}
		})
	}
}

// An invalid mode must not turn into a weaker one in the DSN.
func TestGetDSNKeepsInvalidModeForTheDriverToRefuse(t *testing.T) {
	for _, mode := range []string{"sometimes", "verify-full"} {
		c := Connection{Username: "u", Host: "localhost", Port: 5432, SSLMode: mode}
		if !strings.Contains(c.GetDSN(), "sslmode="+mode) {
			t.Errorf("%s: DSN %q does not carry the mode", mode, c.GetDSN())
		}
	}
	if _, err := pgx.ParseConfig((Connection{Username: "u", Host: "localhost", Port: 5432, SSLMode: "sometimes"}).GetDSN()); err == nil {
		t.Error("driver accepted an invalid mode")
	}
}

func TestConnectionLogValueOmitsPassword(t *testing.T) {
	c := Connection{Name: "prod", Host: "db.example.com", Port: 5432, Username: "app", Password: "hunter2"}

	var buf bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&buf, nil))
	log.Info("value", "conn", c)
	log.Info("pointer", "conn", &c)

	out := buf.String()
	if strings.Contains(out, "hunter2") {
		t.Fatalf("password logged: %s", out)
	}
	if !strings.Contains(out, "db.example.com") || !strings.Contains(out, `"username":"app"`) {
		t.Fatalf("settings missing from the log: %s", out)
	}
}
