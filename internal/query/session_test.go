package query

import (
	"path/filepath"
	"sync"
	"testing"

	"pureSQL/internal/conn"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest/pgfake"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"
)

// fakeSession is a session on a server that answers what the test says. Its
// watcher does not run.
func fakeSession(t *testing.T, o pgfake.Options) (*Session, *conn.Service) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	svc := conn.New(st, secrets.NewMemory())
	t.Cleanup(svc.Close)

	c := pgfake.Start(t, o)
	saved, err := svc.Add(bg, c, model.Credentials{Password: c.Password})
	if err != nil {
		t.Fatal(err)
	}
	cs, err := svc.OpenSession(bg, saved.Uuid.String(), "", nil)
	if err != nil {
		t.Fatal(err)
	}
	e := NewEngine(svc, DefaultBudget)
	t.Cleanup(e.Close)
	return newSession(e, cs, "fake"), svc
}

// A tab is closed while its connection is changed: both look at what broke the
// session. Only the race detector can see this one fail, and not every time, so
// it is tried more than once.
func TestCloseWhileTheConnectionIsRetired(t *testing.T) {
	for range 6 {
		s, svc := fakeSession(t, pgfake.Options{})
		svc.Close() // retires the session

		s.runMu.Lock() // a run that is not over yet
		closed := make(chan error)
		go func() { closed <- s.Close(bg) }()
		<-s.stop

		// The watcher picks one of two channels that are both ready. With a few
		// of them, one says why the session broke.
		var watchers sync.WaitGroup
		for range 8 {
			watchers.Go(s.watch)
		}
		s.runMu.Unlock()

		if err := <-closed; err != nil {
			t.Errorf("Close = %v", err)
		}
		watchers.Wait()
	}
}
