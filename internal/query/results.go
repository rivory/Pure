package query

import (
	"strconv"
	"strings"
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

	// hashes are those of the cells, row after row, for a set whose rows may be
	// edited, and edit is what writing them needs, nil when they cannot be.
	hashes []uint64
	edit   *editInfo
	// held: the user is editing the set, so it is not dropped to free memory.
	held bool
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
	hashes  []uint64
	bytes   int64
	sql     string
}

// The rows start as an empty list, not nil: a result with none reaches the
// screen as [] and not as null.
func (s *resultStore) fill(session string) *filler {
	return &filler{s: s, session: session, rows: [][]any{}}
}

// add keeps a row, or says the memory is full: then the result set stops here.
func (f *filler) add(row []any, size int64, hashes ...uint64) bool {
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
	f.hashes = append(f.hashes, hashes...)
	f.bytes += size
	return true
}

// put stores the finished set under id.
func (f *filler) put(id string, columns ...Column) {

	f.s.mu.Lock()
	defer f.s.mu.Unlock()

	f.s.clock++
	f.s.sets[id] = &stored{
		id: id, session: f.session, rows: f.rows, bytes: f.bytes, used: f.s.clock,
		columns: columns, hashes: f.hashes, sql: f.sql,
	}
}

// discard gives back what the filler charged, for a statement that failed.
func (f *filler) discard() {
	f.s.mu.Lock()
	defer f.s.mu.Unlock()

	f.s.used -= f.bytes
	f.rows, f.hashes, f.bytes = nil, nil, 0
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

// evictLocked drops the set read the longest ago that is not held. It reports whether there was one.
func (s *resultStore) evictLocked() bool {
	var oldest *stored
	for _, e := range s.sets {
		if e.held {
			continue
		}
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
	ids := make([]int, end-offset)
	for i := range ids {
		ids[i] = offset + i
	}
	return Page{Rows: e.rows[offset:end], Offset: offset, Total: total, RowIDs: ids}, nil
}

// setEdit keeps what writing to the set needs, nil when it is read-only.
func (s *resultStore) setEdit(id string, info *editInfo) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if e := s.sets[id]; e != nil {
		e.edit = info
		if info == nil {
			s.used -= int64(len(e.hashes)) * hashSize
			e.bytes -= int64(len(e.hashes)) * hashSize
			e.hashes = nil
		}
	}
}

// hold keeps a set in memory, or lets it go again.
func (s *resultStore) hold(id string, held bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	e := s.sets[id]
	if e == nil {
		if !held {
			return nil
		}
		return discarded()
	}
	e.held = held
	return nil
}

// rowIDs are the numbers of the rows of the spans (see Page.RowIDs).
func (s *resultStore) rowIDs(id string, column int, desc bool, spans []Span) ([]int, error) {
	rows, order, err := s.ordered(id, column, desc)
	if err != nil {
		return nil, err
	}
	picks, err := picked(len(rows), spans)
	if err != nil {
		return nil, err
	}
	if order != nil {
		for i, at := range picks {
			picks[i] = order[at]
		}
	}
	return picks, nil
}

// rowName names a row by the hashes of its key. It means nothing outside this run
// of the application.
func rowName(hashes []uint64) string {
	parts := make([]string, len(hashes))
	for i, h := range hashes {
		parts[i] = strconv.FormatUint(h, 36)
	}
	return strings.Join(parts, "-")
}

// locate finds rows by their names (see ApplyResult.Added): their places in the
// order of one column, from the first. Those the set does not have are left out.
func (s *resultStore) locate(id string, names []string, column int, desc bool) ([]int, error) {
	rows, order, err := s.ordered(id, column, desc)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	e := s.sets[id]
	if e == nil {
		s.mu.Unlock()
		return nil, discarded()
	}
	hashes, info, n := e.hashes, e.edit, len(e.columns)
	s.mu.Unlock()

	out := []int{}
	if info == nil || len(hashes) != len(rows)*n {
		return out, nil
	}
	wanted := make(map[string]bool, len(names))
	for _, name := range names {
		wanted[name] = true
	}
	key := make([]uint64, len(info.key))
	for at := range rows {
		row := at
		if order != nil {
			row = order[at]
		}
		for i, k := range info.key {
			key[i] = hashes[row*n+k]
		}
		if wanted[rowName(key)] {
			out = append(out, at)
		}
	}
	return out, nil
}

// editing returns a set of a session, to write to its table. The rows, hashes
// and columns of a stored set never change.
func (s *resultStore) editing(id, session string) (*stored, *editInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	e := s.sets[id]
	if e == nil || e.session != session {
		return nil, nil, discarded()
	}
	s.clock++
	e.used = s.clock
	if e.edit == nil {
		return nil, nil, apperr.New(apperr.CodeValidation, "The rows of this result cannot be edited.")
	}
	return e, e.edit, nil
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
