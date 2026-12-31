package conn

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"time"

	"pureSQL/internal/model"

	"github.com/google/uuid"
)

// Duplicate saves a copy of a connection, last in the list, and returns it as
// the frontend sees it. What is known of its secrets is copied too, here and
// never through the frontend; a copy whose password is not known asks for it.
// It does not connect.
func (c *Service) Duplicate(ctx context.Context, id string) (model.Connection, error) {
	if err := c.ready(); err != nil {
		return model.Connection{}, err
	}

	stored, err := c.store.ListConnections(ctx)
	if err != nil {
		return model.Connection{}, err
	}
	source, _, err := c.find(ctx, id)
	if err != nil {
		return model.Connection{}, err
	}
	password, err := c.password(id, source.SavePassword)
	known := err == nil
	if err != nil && !errors.Is(err, ErrPasswordRequired) {
		return model.Connection{}, err
	}

	sshSecret, err := c.sshSecret(id, model.SSH(source.SSH), source.SavePassword)
	if err != nil {
		return model.Connection{}, err
	}

	names := make(map[string]bool, len(stored))
	for _, sc := range stored {
		names[sc.Name] = true
	}
	copied := source
	copied.ID = uuid.NewString()
	copied.Name = copyName(source.Name, names)
	copied.CreatedAt = time.Time{} // now

	copies := map[string]string{}
	if known {
		copies[copied.ID] = password
	}
	if sshSecret != "" {
		copies[sshKey(copied.ID)] = sshSecret
	}
	saved := source.SavePassword && c.hasKeychain()
	if saved {
		for key, secret := range copies {
			if err := c.secrets.Set(key, secret); err != nil {
				_ = c.deleteSecrets(copied.ID)
				return model.Connection{}, fmt.Errorf("store password: %w", err)
			}
		}
	}
	if err := c.store.SaveConnection(ctx, copied); err != nil {
		if saved {
			_ = c.deleteSecrets(copied.ID) // do not leave an orphaned secret
		}
		return model.Connection{}, err
	}
	for key, secret := range copies {
		c.sessionSet(key, secret)
	}

	sc, position, err := c.find(ctx, copied.ID)
	if err != nil {
		return model.Connection{}, err
	}
	conn, err := toModel(sc, position)
	conn.SavePassword = conn.SavePassword && c.hasKeychain()

	return conn, err
}

// copySuffix is what copyName adds, so that a copy of a copy is numbered and
// not called "X copy copy".
var copySuffix = regexp.MustCompile(` copy( \d+)?$`)

// copyName is "X copy", or "X copy 2" and so on when that name is taken.
func copyName(name string, taken map[string]bool) string {
	base := copySuffix.ReplaceAllString(name, "") + " copy"
	next := base
	for n := 2; taken[next]; n++ {
		next = base + " " + strconv.Itoa(n)
	}

	return next
}

// TestSaved checks that the server accepts a saved connection, with a
// connection of its own. It changes nothing: neither the active connection nor
// what is saved. A password that is not known is ErrPasswordRequired.
func (c *Service) TestSaved(ctx context.Context, id string) error {
	conn, err := c.Resolve(ctx, id)
	if err != nil {
		return err
	}

	return c.testConn(ctx, conn)
}
