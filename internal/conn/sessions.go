package conn

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"time"

	"pureSQL/internal/apperr"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgconn/ctxwatch"
)

// cancelDelay is how long a cancelled request waits for the server to answer
// the cancel before the connection is given up on.
const cancelDelay = 5 * time.Second

// ErrChanged says that the saved connection of a session is not what it was when
// the session was opened.
var ErrChanged = apperr.New(apperr.CodeConnRefused, "This connection was changed or removed. Open the tab again.")

// Session is one dedicated connection to a database, for a SQL tab. A
// transaction, a search_path or any other setting of a session lives as long as
// the session does, which a pooled connection cannot promise.
//
// The owner (internal/query) runs statements on Conn, one at a time, and closes
// the session when Done is closed or when the tab goes away.
type Session struct {
	// Conn is the connection. Only one goroutine uses it at a time.
	Conn *pgx.Conn
	// Production: the connection is marked as one, see model.Connection.
	Production bool

	svc      *Service
	id       uuid.UUID
	database string
	settings string

	done     chan struct{}
	doneOnce sync.Once
	closed   sync.Once
}

// Done is closed when the connection must not be used any more: it was deleted,
// its password or address changed, or the application is closing. The owner
// stops the current statement and calls Close.
func (s *Session) Done() <-chan struct{} { return s.done }

// ConnectionID is the UUID of the saved connection of the session.
func (s *Session) ConnectionID() uuid.UUID { return s.id }

// Database is the database the session is on.
func (s *Session) Database() string { return s.database }

func (s *Session) retire() { s.doneOnce.Do(func() { close(s.done) }) }

// Close closes the connection and forgets the session. It is safe to call twice.
func (s *Session) Close(ctx context.Context) error {
	var err error
	s.closed.Do(func() {
		s.retire()
		s.svc.sessionsMu.Lock()
		if set := s.svc.sessions[s.id]; set != nil {
			delete(set, s)
			if len(set) == 0 {
				delete(s.svc.sessions, s.id)
			}
		}
		s.svc.sessionsMu.Unlock()
		err = s.Conn.Close(ctx)
	})
	return err
}

// OpenSession opens a dedicated connection to database (the connection's own
// database when empty). onNotice receives the NOTICE messages the server sends.
//
// The connection describes each statement before it runs it, and caches
// nothing, so a DDL statement never fails a later one with "cached plan must
// not change result type". A cancelled context sends a PostgreSQL cancel
// request and keeps the connection, instead of closing it.
func (c *Service) OpenSession(ctx context.Context, id, database string, onNotice pgconn.NoticeHandler) (*Session, error) {
	conn, err := c.Resolve(ctx, id)
	if err != nil {
		return nil, err
	}
	if database == "" {
		database = conn.EffectiveDatabase()
	}
	pool, err := pgxConfig(conn, database)
	if err != nil {
		return nil, err
	}
	config := pool.ConnConfig
	// Only query tabs: reading the schema is not to be cut short.
	if conn.StatementTimeout > 0 {
		config.RuntimeParams["statement_timeout"] = strconv.Itoa(conn.StatementTimeout) + "s"
	}
	timeout := connectTimeoutOf(conn)
	config.ConnectTimeout = timeout
	tunnel := c.tunnel(conn)
	useTunnel(config, tunnel)
	config.DefaultQueryExecMode = pgx.QueryExecModeDescribeExec
	config.StatementCacheCapacity = 0
	config.DescriptionCacheCapacity = 0
	config.OnNotice = onNotice
	config.BuildContextWatcherHandler = func(pc *pgconn.PgConn) ctxwatch.Handler {
		return &pgconn.CancelRequestContextWatcherHandler{Conn: pc, DeadlineDelay: cancelDelay}
	}

	tunnelCtx, cancel := context.WithTimeout(ctx, timeout)
	err = connectTunnel(tunnelCtx, tunnel)
	cancel()
	if err != nil {
		c.forgetTunnel(conn)
		return nil, err
	}
	pg, err := pgx.ConnectConfig(ctx, config)
	if err != nil {
		return nil, err
	}

	s := &Session{
		Conn:       pg,
		Production: conn.Production,
		svc:        c,
		id:         conn.Uuid,
		database:   database,
		settings:   poolSettings(conn, database),
		done:       make(chan struct{}),
	}
	c.sessionsMu.Lock()
	if c.sessionsClosed {
		c.sessionsMu.Unlock()
		_ = pg.Close(ctx)
		return nil, errClosed
	}
	if c.sessions == nil {
		c.sessions = make(map[uuid.UUID]map[*Session]struct{})
	}
	if c.sessions[s.id] == nil {
		c.sessions[s.id] = make(map[*Session]struct{})
	}
	c.sessions[s.id][s] = struct{}{}
	c.sessionsMu.Unlock()

	if err := c.checkCurrent(ctx, s); err != nil {
		_ = s.Close(ctx)
		return nil, err
	}

	return s, nil
}

// checkCurrent returns an error when the connection of a session was edited or
// deleted while the session was being opened: it has the old settings then, and
// could write to a connection that is read only now.
//
// The session must be registered already. Update and Delete change what Resolve
// reads first and retire the registered sessions last, so a change that comes
// too late to be seen here finds the session.
func (c *Service) checkCurrent(ctx context.Context, s *Session) error {
	now, err := c.Resolve(ctx, s.id.String())
	if errors.Is(err, ErrConnectionNotFound) {
		return ErrChanged
	}
	if err != nil {
		return err
	}
	if s.settings != poolSettings(now, s.database) {
		return ErrChanged
	}
	return nil
}

// closeSessionsWhere tells the owners of the sessions of a connection that match
// to stop (it closes their Done channel). It does not wait.
func (c *Service) closeSessionsWhere(id uuid.UUID, match func(*Session) bool) {
	c.sessionsMu.Lock()
	var hit []*Session
	for s := range c.sessions[id] {
		if match(s) {
			hit = append(hit, s)
		}
	}
	c.sessionsMu.Unlock()

	for _, s := range hit {
		s.retire()
	}
}

// closeAllSessions stops every session and refuses new ones.
func (c *Service) closeAllSessions() {
	c.sessionsMu.Lock()
	c.sessionsClosed = true
	var all []*Session
	for _, set := range c.sessions {
		for s := range set {
			all = append(all, s)
		}
	}
	c.sessionsMu.Unlock()

	for _, s := range all {
		s.retire()
	}
}

// SessionPIDs are the server processes of the sessions of a connection.
func (c *Service) SessionPIDs(id uuid.UUID) []int32 {
	c.sessionsMu.Lock()
	defer c.sessionsMu.Unlock()

	pids := []int32{}
	for s := range c.sessions[id] {
		pids = append(pids, int32(s.Conn.PgConn().PID()))
	}
	return pids
}

// SessionCount is how many sessions the connection has open. For tests.
func (c *Service) SessionCount(id uuid.UUID) int {
	c.sessionsMu.Lock()
	defer c.sessionsMu.Unlock()

	return len(c.sessions[id])
}
