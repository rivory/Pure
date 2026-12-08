package backend

import (
	"encoding/json"
	"strings"
	"testing"
)

// These tests need no PostgreSQL server, see offlineService.

func TestAddKeepsDatabaseAndSSLMode(t *testing.T) {
	svc, _, tested := offlineService(t, t.TempDir())
	in := newConn("c", "")
	in.Database, in.SSLMode = "shopping_db", "require"

	if err := svc.AddConnection(in, "pw"); err != nil {
		t.Fatal(err)
	}

	got, err := svc.ListConnections()
	if err != nil || len(got) != 1 {
		t.Fatalf("list: %v, %v", got, err)
	}
	if got[0].Database != "shopping_db" || got[0].SSLMode != "require" {
		t.Errorf("database %q, ssl mode %q", got[0].Database, got[0].SSLMode)
	}
	if len(*tested) != 1 || (*tested)[0].Database != "shopping_db" || (*tested)[0].SSLMode != "require" {
		t.Errorf("the connection test did not get them: %+v", *tested)
	}
	b, _ := json.Marshal(got[0])
	if !strings.Contains(string(b), `"database":"shopping_db"`) || !strings.Contains(string(b), `"sslMode":"require"`) {
		t.Errorf("json = %s", b)
	}

	// Left empty, they stay empty: the defaults are applied when connecting.
	if err := svc.AddConnection(newConn("d", ""), "pw"); err != nil {
		t.Fatal(err)
	}
	got, _ = svc.ListConnections()
	if got[1].Database != "" || got[1].SSLMode != "" {
		t.Errorf("defaults were stored: %q, %q", got[1].Database, got[1].SSLMode)
	}
}

func TestAddAndUpdateRejectUnsupportedSSLModes(t *testing.T) {
	for _, mode := range []string{"verify-ca", "verify-full", "allow", "REQUIRE", "yes"} {
		svc, _, tested := offlineService(t, t.TempDir())
		in := newConn("c", "")
		in.SSLMode = mode

		if err := svc.AddConnection(in, "pw"); err == nil {
			t.Errorf("%q: AddConnection accepted it", mode)
		}
		if got, _ := svc.ListConnections(); len(got) != 0 {
			t.Errorf("%q: saved %+v", mode, got)
		}
		if len(*tested) != 0 {
			t.Errorf("%q: the server was tried with an invalid mode", mode)
		}

		if err := svc.AddConnection(newConn("ok", ""), "pw"); err != nil {
			t.Fatal(err)
		}
		conns, _ := svc.ListConnections()
		edit := conns[0]
		edit.SSLMode = mode
		before := len(*tested)
		if err := svc.UpdateConnection(edit, ""); err == nil {
			t.Errorf("%q: UpdateConnection accepted it", mode)
		}
		if len(*tested) != before {
			t.Errorf("%q: the server was tried with an invalid mode", mode)
		}
		after, _ := svc.ListConnections()
		if after[0].SSLMode != "" {
			t.Errorf("%q: stored %q", mode, after[0].SSLMode)
		}
	}
}

func TestUpdateChangesDatabaseAndSSLMode(t *testing.T) {
	svc, _, tested := offlineService(t, t.TempDir())
	if err := svc.AddConnection(newConn("c", ""), "pw"); err != nil {
		t.Fatal(err)
	}
	conns, _ := svc.ListConnections()
	edit := conns[0]
	edit.Database, edit.SSLMode = "other", "disable"

	if err := svc.UpdateConnection(edit, ""); err != nil {
		t.Fatal(err)
	}
	if last := (*tested)[len(*tested)-1]; last.Database != "other" || last.SSLMode != "disable" {
		t.Errorf("tested %+v", last)
	}
	after, _ := svc.ListConnections()
	if after[0].Database != "other" || after[0].SSLMode != "disable" {
		t.Errorf("stored %q, %q", after[0].Database, after[0].SSLMode)
	}
}
