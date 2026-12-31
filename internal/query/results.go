package query

import (
	"sync"

	"pureSQL/internal/apperr"
)

// The limits of a result set held for the screen. The rows are read from the
// server once and paged out from memory (see Engine.GetPage), so both are caps
// on memory, not on what the user may query.
const (
	// MaxRows is how many rows of one result set are kept.
	MaxRows = 50_000
	// DefaultBudget is how much memory all the result sets of an engine share.
	DefaultBudget int64 = 64 << 20
	// FirstPage is how many rows come with the result of a run.
	FirstPage = 500

	// perValue and perRow are what a value and a row cost besides their bytes:
	// the interface, the slice header and the map of a row.
	perValue = 24
	perRow   = 64
)

// resultStore holds the finished result sets. When they pass the budget the one read
// the longest ago is dropped.
type resultStore struct {
	mu     sync.Mutex
	budget int64
	used   int64
	clock  uint64
	sets   map[string]*stored
}

type stored struct {
	id      string
	session string
	rows    [][]any
	bytes   int64
	used    uint64
	// The columns, to sort by and to name what is copied, and the last order made
	// (see sort.go).
	columns     []Column
	order       []int
	orderColumn int
	orderDesc   bool
	// The statement, when an export can run it again (ResultSet.Rerunnable).
	sql string
}

func discarded() error {
	return apperr.New(apperr.CodeNotFound, "That result was discarded. Run the query again.")
}

func newResultStore(budget int64) *resultStore {
	return &resultStore{budget: budget, sets: make(map[string]*stored)}
}

// filler collects the rows of the result set being read and charges them to the
// budget as they come. Its rows are not evictable until put.
type filler struct {
	s       *resultStore
	session string
	rows    [][]any
	bytes   int64
	sql     string
}

// The rows start as an empty list, not nil: a result with none reaches the
// screen as [] and not as null.
func (s *resultStore) fill(session string) *filler {
	return &filler{s: s, session: session, rows: [][]any{}}
}

// add keeps a row, or says the memory is full: then the result set stops here.
func (f *filler) add(row []any, size int64) bool {
	f.s.mu.Lock()
	defer f.s.mu.Unlock()

	f.s.used += size
	for f.s.used > f.s.budget && f.s.evictLocked() {
	}
	if f.s.used > f.s.budget {
		f.s.used -= size
		return false
	}
	f.rows = append(f.rows, row)
	f.bytes += size
	return true
}

// put stores the finished set under id.
func (f *filler) put(id string, columns ...Column) {

	f.s.mu.Lock()
	defer f.s.mu.Unlock()

	f.s.clock++
	f.s.sets[id] = &stored{id: id, session: f.session, rows: f.rows, bytes: f.bytes, used: f.s.clock, columns: columns, sql: f.sql}
}

// discard gives back what the filler charged, for a statement that failed.
func (f *filler) discard() {
	f.s.mu.Lock()
	defer f.s.mu.Unlock()

	f.s.used -= f.bytes
	f.rows, f.bytes = nil, 0
}

// statement is the SQL that made a set and the session it ran on, "" when it is
// not to be run again.
func (s *resultStore) statement(id string) (sql, session string, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	e := s.sets[id]
	if e == nil {
		return "", "", discarded()
	}
	return e.sql, e.session, nil
}

// evictLocked drops the set read the longest ago. It reports whether there was one.
func (s *resultStore) evictLocked() bool {
	var oldest *stored
	for _, e := range s.sets {
		if oldest == nil || e.used < oldest.used {
			oldest = e
		}
	}
	if oldest == nil {
		return false
	}
	delete(s.sets, oldest.id)
	s.used -= oldest.bytes
	return true
}

// page returns rows [offset, offset+limit) of a set and counts as a read of it.
func (s *resultStore) page(id string, offset, limit int) (Page, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	e := s.sets[id]
	if e == nil {
		return Page{}, discarded()
	}
	s.clock++
	e.used = s.clock

	total := len(e.rows)
	if offset < 0 {
		offset = 0
	}
	if offset > total {
		offset = total
	}
	end := total
	if limit >= 0 && limit < total-offset {
		end = offset + limit
	}
	return Page{Rows: e.rows[offset:end], Offset: offset, Total: total}, nil
}

// dropSession forgets every result set of a session.
func (s *resultStore) dropSession(session string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for id, e := range s.sets {
		if e.session == session {
			delete(s.sets, id)
			s.used -= e.bytes
		}
	}
}

// usedBytes is how much the finished sets hold. For tests.
func (s *resultStore) usedBytes() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.used
}
