package conn

import (
	"errors"
	"strings"
	"testing"

	"pureSQL/internal/apperr"
	"pureSQL/internal/model"
)

func TestTheKnownPasswordGoesNowhereElse(t *testing.T) {
	tunnel := model.SSH{Enabled: true, Host: "bastion", Port: 22, User: "me", Auth: "agent"}
	for name, tc := range map[string]struct {
		was, now func(*model.Connection)
		// reason is a part of the message, "" when the password is used.
		reason string
	}{
		"host":              {now: func(c *model.Connection) { c.Host = "evil.example.com" }, reason: "address"},
		"port":              {now: func(c *model.Connection) { c.Port = 6543 }, reason: "address"},
		"user":              {now: func(c *model.Connection) { c.Username = "bob" }, reason: "user name"},
		"tunnel on":         {now: func(c *model.Connection) { c.SSH = tunnel }, reason: "SSH"},
		"tunnel off":        {was: func(c *model.Connection) { c.SSH = tunnel }, now: func(c *model.Connection) { c.SSH.Enabled = false }, reason: "SSH"},
		"another tunnel":    {was: func(c *model.Connection) { c.SSH = tunnel }, now: func(c *model.Connection) { c.SSH.Host = "evil" }, reason: "SSH"},
		"no encryption":     {now: func(c *model.Connection) { c.SSLMode = model.SSLDisable }, reason: "SSL mode"},
		"weaker than auto":  {now: func(c *model.Connection) { c.SSLMode = model.SSLPrefer }, reason: "SSL mode"},
		"no name check":     {was: func(c *model.Connection) { c.SSLMode = model.SSLVerifyFull }, now: func(c *model.Connection) { c.SSLMode = model.SSLVerifyCA }, reason: "SSL mode"},
		"auto, written out": {now: func(c *model.Connection) { c.SSLMode = model.SSLRequire }},
		"stronger":          {now: func(c *model.Connection) { c.SSLMode = model.SSLVerifyFull }},
		"same tunnel":       {was: func(c *model.Connection) { c.SSH = tunnel }, now: func(c *model.Connection) { c.SSH.Host = " bastion " }},
		"the rest": {now: func(c *model.Connection) {
			c.Name, c.Database, c.ReadOnly, c.Production, c.StatementTimeout = "new", "other", true, true, 30
		}},
	} {
		t.Run(name, func(t *testing.T) {
			svc, sec, tested := offlineService(t, t.TempDir())
			in := newConn("c", "")
			if tc.was != nil {
				tc.was(&in)
			}
			saved, err := svc.Add(bg, in, creds("pw"))
			if err != nil {
				t.Fatal(err)
			}
			edit := saved
			tc.now(&edit)

			for action, do := range map[string]func(model.Credentials) error{
				"TestSettings": func(c model.Credentials) error { return svc.TestSettings(bg, edit, c) },
				"Update":       func(c model.Credentials) error { return svc.Update(bg, edit, c) },
			} {
				*tested = nil
				err := do(creds(""))
				if tc.reason == "" {
					if err != nil || (*tested)[0].Password != "pw" {
						t.Errorf("%s: err = %v, tested %d times, want the known password used", action, err, len(*tested))
					}
					continue
				}
				if apperr.From(err).Code != apperr.CodePasswordRequired || !strings.Contains(err.Error(), tc.reason) {
					t.Errorf("%s: err = %v, want PASSWORD_REQUIRED about the %s", action, err, tc.reason)
				}
				if len(*tested) != 0 {
					t.Errorf("%s: the server was contacted", action)
				}
				if got, _ := svc.Resolve(bg, saved.Uuid.String()); got.Host != saved.Host || got.Port != saved.Port || got.Password != "pw" {
					t.Errorf("%s: the saved connection changed", action)
				}
			}
			if tc.reason == "" {
				return
			}
			// Typed, it is used and kept.
			if err := svc.Update(bg, edit, creds("typed")); err != nil {
				t.Fatal(err)
			}
			if got, _ := sec.Get(saved.Uuid.String()); got != "typed" {
				t.Error("the typed password was not saved")
			}
		})
	}
}

// A server that asks for no password has none to keep back, and the form cannot
// say "none" in another way than empty.
func TestAConnectionWithoutAPasswordCanMove(t *testing.T) {
	svc, _, tested := offlineService(t, t.TempDir())
	saved, err := svc.Add(bg, newConn("c", ""), creds(""))
	if err != nil {
		t.Fatal(err)
	}
	saved.Host = "other.example.com"

	if err := svc.Update(bg, saved, creds("")); err != nil {
		t.Fatal(err)
	}
	var needed *model.PasswordNeededError
	if err := svc.TestSettings(bg, saved, creds("")); errors.As(err, &needed) {
		t.Error("asked for a password there is not")
	}
	if last := (*tested)[len(*tested)-1]; last.Host != "other.example.com" {
		t.Errorf("tested %s", last.Host)
	}
}
