package conn

import (
	"context"
	"errors"
	"sync"
	"testing"

	"pureSQL/internal/model"
	"pureSQL/internal/pgtest/pgfake"
)

// openWhile opens a session on a server that lets change run after the settings
// were read, before it accepts the login.
func openWhile(t *testing.T, change func(*Service, model.Connection) error) (*Service, model.Connection, *Session, error) {
	t.Helper()
	svc, _ := newService(t)
	t.Cleanup(svc.Close)
	svc.testConn = func(context.Context, model.Connection) error { return nil }

	var saved model.Connection
	var once sync.Once
	saved = save(t, svc, pgfake.Start(t, pgfake.Options{Login: func() {
		once.Do(func() {
			if err := change(svc, saved); err != nil {
				t.Errorf("change: %v", err)
			}
		})
	}}))
	s, err := svc.OpenSession(bg, saved.Uuid.String(), "", nil)
	return svc, saved, s, err
}

func TestASessionOpenedDuringAChangeIsRefused(t *testing.T) {
	for name, change := range map[string]func(*Service, model.Connection) error{
		"made read only": func(svc *Service, c model.Connection) error {
			c.ReadOnly = true
			return svc.Update(bg, c, creds(""))
		},
		"new password": func(svc *Service, c model.Connection) error {
			return svc.Update(bg, c, creds("other"))
		},
		"deleted": func(svc *Service, c model.Connection) error {
			return svc.Delete(bg, c.Uuid.String())
		},
	} {
		t.Run(name, func(t *testing.T) {
			svc, saved, s, err := openWhile(t, change)
			if !errors.Is(err, ErrChanged) {
				t.Errorf("err = %v, want ErrChanged", err)
			}
			if s != nil {
				t.Error("got a session with the old settings")
			}
			if n := svc.SessionCount(saved.Uuid); n != 0 {
				t.Errorf("%d sessions are left", n)
			}
		})
	}
}

func TestASessionOpenedDuringARenameIsKept(t *testing.T) {
	_, _, s, err := openWhile(t, func(svc *Service, c model.Connection) error {
		c.Name = "renamed"
		return svc.Update(bg, c, creds(""))
	})
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-s.Done():
		t.Error("the session was retired")
	default:
	}
}
