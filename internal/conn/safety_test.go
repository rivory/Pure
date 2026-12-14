package conn

import (
	"strings"
	"testing"

	"pureSQL/internal/pgtest"
)

func TestASafeConnectionStartsItsSessionsThatWay(t *testing.T) {
	server := pgtest.Server(t)
	server.ReadOnly = true
	server.StatementTimeout = 1
	svc, saved := testService(t, server)

	s, err := svc.OpenSession(bg, saved.Uuid.String(), "", nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Conn.Close(bg) })

	_, err = s.Conn.Exec(bg, "create table zz_read_only (id int)")
	if err == nil || !strings.Contains(err.Error(), "read-only") {
		t.Errorf("writing: got %v, want a read-only error", err)
	}
	_, err = s.Conn.Exec(bg, "select pg_sleep(3)")
	if err == nil || !strings.Contains(err.Error(), "statement timeout") {
		t.Errorf("sleeping: got %v, want a timeout", err)
	}
}
