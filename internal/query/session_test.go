package query

import (
	"errors"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"pureSQL/internal/conn"
	"pureSQL/internal/model"
	"pureSQL/internal/pgtest/pgfake"
	"pureSQL/internal/secrets"
	"pureSQL/internal/store"
)

// TxStatus is where the session is in a transaction now.
func (s *Session) TxStatus() TxStatus { return txStatus(s.cs.Conn.PgConn().TxStatus()) }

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

// lateCancel answers as a server on which the cancel of an earlier statement
// hits the first ROLLBACK. Every statement but BEGIN fails.
func lateCancel() func(string) (string, byte) {
	rollbacks := 0
	return func(sql string) (string, byte) {
		switch {
		case strings.HasPrefix(sql, "BEGIN"):
			return "", 'T'
		case sql != "ROLLBACK":
			return "42501", 'E'
		}
		if rollbacks++; rollbacks == 1 {
			return "57014", 'E'
		}
		return "", 'I'
	}
}

func TestALateCancelOfARollbackKeepsTheConnection(t *testing.T) {
	for name, work := range map[string]func(*Session) error{
		"apply": func(s *Session) error {
			if _, err := s.cs.Conn.Exec(bg, "BEGIN"); err != nil {
				return err
			}
			_, err := s.giveUp(bg, -1, errors.New("refused"))
			return err
		},
		"linked rows": func(s *Session) error {
			if _, err := s.linked(bg, nil); err == nil {
				return errors.New("linked worked")
			}
			return nil
		},
		"export": func(s *Session) error {
			if _, err := s.cs.Conn.Exec(bg, "BEGIN"); err != nil {
				return err
			}
			s.endRead()
			return nil
		},
	} {
		t.Run(name, func(t *testing.T) {
			s, _ := fakeSession(t, pgfake.Options{Answer: lateCancel()})
			if err := work(s); err != nil {
				t.Error(err)
			}
			if s.cs.Conn.IsClosed() {
				t.Fatal("the connection was closed")
			}
			if got := s.cs.Conn.PgConn().TxStatus(); got != 'I' {
				t.Errorf("transaction status = %c, want I", got)
			}
		})
	}
}
