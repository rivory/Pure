package model

import (
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestGetDSNRoundTrips(t *testing.T) {
	tests := map[string]Connection{
		"plain":               {Username: "postgres", Password: "postgres", Host: "localhost", Port: 5432},
		"reserved characters": {Username: "us@r:name", Password: "p@ss:w/rd?#% x", Host: "db.example.com", Port: 6543},
		"IPv6 host":           {Username: "postgres", Password: "secret", Host: "::1", Port: 5432},
	}

	for name, want := range tests {
		t.Run(name, func(t *testing.T) {
			got, err := pgx.ParseConfig(want.GetDSN())
			if err != nil {
				t.Fatal(err)
			}
			if got.User != want.Username || got.Password != want.Password {
				t.Errorf("credentials = %q / %q, want %q / %q", got.User, got.Password, want.Username, want.Password)
			}
			if got.Host != want.Host || int(got.Port) != want.Port {
				t.Errorf("address = %s port %d, want %s port %d", got.Host, got.Port, want.Host, want.Port)
			}
		})
	}
}
