package query

import (
	"context"
	"sync"

	"pureSQL/internal/conn"

	"github.com/google/uuid"
)

// Engine runs the SQL of the tabs. It owns their sessions and the memory the
// result sets share.
type Engine struct {
	conns   *conn.Service
	results *resultStore

	mu       sync.Mutex
	sessions map[string]*Session
}

// NewEngine returns an engine whose result sets share budget bytes.
func NewEngine(conns *conn.Service, budget int64) *Engine {
	return &Engine{conns: conns, results: newResultStore(budget), sessions: make(map[string]*Session)}
}

// Open opens a session on a database of the saved connection connUUID (its own
// database when empty).
func (e *Engine) Open(ctx context.Context, connUUID, database string) (*Session, error) {
	s := newSession(e, nil, uuid.NewString())
	cs, err := e.conns.OpenSession(ctx, connUUID, database, s.onNotice)
	if err != nil {
		return nil, err
	}
	s.cs = cs

	e.mu.Lock()
	e.sessions[s.id] = s
	e.mu.Unlock()
	go s.watch()
	return s, nil
}

// Session returns an open session by its ID.
func (e *Engine) Session(id string) (*Session, bool) {
	e.mu.Lock()
	defer e.mu.Unlock()

	s, ok := e.sessions[id]
	return s, ok
}

// GetPage returns rows of a result set a run produced.
func (e *Engine) GetPage(resultID string, offset, limit int) (Page, error) {
	return e.results.page(resultID, offset, limit)
}

// Find looks for a text in every row kept of a result set, without regard to
// case. The rows are numbered as GetSortedPage orders them for the same column,
// or as GetPage does when column is -1.
func (e *Engine) Find(resultID, needle string, column int, desc bool) (Found, error) {
	return e.results.find(resultID, needle, column, desc)
}

// Copy writes rows of a result set, those of the spans or all that are kept
// when there is none, as CSV, JSON, INSERT statements or tab-separated values,
// in the order of GetSortedPage, or of GetPage when column is -1. table is the
// name the INSERTs write to, as SQL.
func (e *Engine) Copy(resultID, format, table string, column int, desc bool, spans []Span) (Copied, error) {
	return e.results.copy(resultID, format, table, column, desc, spans)
}

// GetSortedPage is GetPage with the rows in the order of one column.
func (e *Engine) GetSortedPage(resultID string, offset, limit, column int, desc bool) (Page, error) {
	return e.results.sortedPage(resultID, offset, limit, column, desc)
}

// RowIDs returns the numbers of rows of a result set (see Page.RowIDs): those of
// the spans in the order of GetSortedPage, or of GetPage when column is -1, and
// all that are kept when there is no span.
func (e *Engine) RowIDs(resultID string, column int, desc bool, spans []Span) ([]int, error) {
	return e.results.rowIDs(resultID, column, desc, spans)
}

// Locate returns the places of the rows that a change set added (see
// ApplyResult.Added) in a result set, in the order of GetSortedPage, or of
// GetPage when column is -1. A row that the query does not return has none.
func (e *Engine) Locate(resultID string, added []string, column int, desc bool) ([]int, error) {
	return e.results.locate(resultID, added, column, desc)
}

// Hold keeps a result set in memory while the user edits it, whatever else is
// run, until it is let go or its session ends.
func (e *Engine) Hold(resultID string, held bool) error {
	return e.results.hold(resultID, held)
}

// Close closes every session.
func (e *Engine) Close() {
	e.mu.Lock()
	all := make([]*Session, 0, len(e.sessions))
	for _, s := range e.sessions {
		all = append(all, s)
	}
	e.mu.Unlock()

	for _, s := range all {
		_ = s.Close(context.Background())
	}
}

func (e *Engine) forget(s *Session) {
	e.mu.Lock()
	delete(e.sessions, s.id)
	e.mu.Unlock()
	e.results.dropSession(s.id)
}
