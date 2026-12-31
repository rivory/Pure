package query

import (
	"cmp"
	"fmt"
	"math"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"time"

	"pureSQL/internal/apperr"
)

// A result set is sorted here, over the rows that are kept, not by running the
// query again. The rows stay as they were read; a sort is an order of their
// indexes. NULLs come last in both directions, and equal values keep the order
// the server gave them.

// sortKind is how the values of a column are compared.
type sortKind int

const (
	sortText sortKind = iota
	sortNumber
	sortTimestamptz
	sortInterval
	sortAddress
)

func kindOf(typeName string) sortKind {
	switch typeName {
	case "int2", "int4", "int8", "float4", "float8", "numeric", "oid":
		return sortNumber
	case "timestamptz":
		return sortTimestamptz
	case "interval":
		return sortInterval
	case "inet", "cidr":
		return sortAddress
	}
	return sortText
}

// sortKey is a value made ready to be compared.
type sortKey struct {
	null bool
	// rank puts -infinity before the values, and infinity and NaN after them.
	rank int
	num  float64
	// text decides between equal numbers, and is all a text has.
	text string
}

func keyOf(v any, kind sortKind) sortKey {
	switch x := v.(type) {
	case nil:
		return sortKey{null: true}
	case bool:
		if x {
			return sortKey{num: 1}
		}
		return sortKey{}
	case int64:
		// The exact digits settle what a float64 cannot tell apart.
		return sortKey{num: float64(x)}
	case float64:
		return sortKey{num: x}
	case string:
		return textKey(x, kind)
	}
	return sortKey{text: fmt.Sprint(v)}
}

func textKey(s string, kind sortKind) sortKey {
	switch s {
	case "-infinity", "-Infinity", "-Inf":
		return sortKey{rank: -1}
	case "infinity", "Infinity", "+Inf":
		return sortKey{rank: 1}
	case "NaN":
		return sortKey{rank: 2}
	}
	switch kind {
	case sortNumber:
		if n, err := strconv.ParseFloat(s, 64); err == nil || math.IsInf(n, 0) {
			return sortKey{num: n, text: digits(s)}
		}
	case sortTimestamptz:
		if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
			return sortKey{num: float64(t.Unix()), text: fmt.Sprintf("%09d", t.Nanosecond())}
		}
	case sortInterval:
		return sortKey{num: intervalSeconds(s)}
	case sortAddress:
		if p, err := netip.ParsePrefix(s); err == nil {
			return sortKey{text: fmt.Sprintf("%d %x %03d", p.Addr().BitLen(), p.Addr().AsSlice(), p.Bits())}
		}
		if a, err := netip.ParseAddr(s); err == nil {
			return sortKey{text: fmt.Sprintf("%d %x %03d", a.BitLen(), a.AsSlice(), a.BitLen())}
		}
	}
	// Letters of either case together, as most databases order text.
	return sortKey{text: strings.ToLower(s) + "\x00" + s}
}

// digits orders two positive whole numbers too long for a float64 to tell apart.
// Other numbers are left to their float64 value.
func digits(s string) string {
	if strings.ContainsAny(s, "-.eE") {
		return ""
	}
	return fmt.Sprintf("%040s", s)
}

// intervalSeconds reads what intervalText writes. A month counts as 30 days, as
// PostgreSQL compares intervals.
func intervalSeconds(s string) float64 {
	var total float64
	fields := strings.Fields(s)
	for i := 0; i < len(fields); i++ {
		if strings.Contains(fields[i], ":") {
			clock, negative := strings.CutPrefix(fields[i], "-")
			var seconds float64
			for _, part := range strings.Split(clock, ":") {
				n, _ := strconv.ParseFloat(part, 64)
				seconds = seconds*60 + n
			}
			if negative {
				seconds = -seconds
			}
			total += seconds
			continue
		}
		n, _ := strconv.ParseFloat(fields[i], 64)
		if i+1 >= len(fields) {
			break
		}
		i++
		switch strings.TrimSuffix(fields[i], "s") {
		case "year":
			total += n * 365.25 * 86400
		case "mon":
			total += n * 30 * 86400
		case "day":
			total += n * 86400
		}
	}
	return total
}

// orderOf is the order of the rows sorted by one column.
func orderOf(rows [][]any, column int, kind sortKind, desc bool) []int {
	keys := make([]sortKey, len(rows))
	order := make([]int, len(rows))
	for i, row := range rows {
		keys[i], order[i] = keyOf(row[column], kind), i
	}
	slices.SortStableFunc(order, func(a, b int) int {
		x, y := keys[a], keys[b]
		if x.null || y.null {
			switch {
			case x.null && y.null:
				return 0
			case x.null:
				return 1
			}
			return -1
		}
		c := cmp.Or(cmp.Compare(x.rank, y.rank), cmp.Compare(x.num, y.num), strings.Compare(x.text, y.text))
		if desc {
			return -c
		}
		return c
	})
	return order
}

// noColumn asks for the rows in the order they were read.
const noColumn = -1

// ordered returns the rows of a set, with their order by a column, or a nil order
// for noColumn. The last order asked for is kept with the set.
func (s *resultStore) ordered(id string, column int, desc bool) ([][]any, []int, error) {
	s.mu.Lock()
	e := s.sets[id]
	if e == nil {
		s.mu.Unlock()
		return nil, nil, discarded()
	}
	s.clock++
	e.used = s.clock
	rows, order := e.rows, e.order
	if column == noColumn {
		s.mu.Unlock()
		return rows, nil, nil
	}
	if column < 0 || column >= len(e.columns) {
		s.mu.Unlock()
		return nil, nil, apperr.New(apperr.CodeValidation, "That column is not in the result.")
	}
	kind := kindOf(e.columns[column].TypeName)
	if e.orderColumn != column || e.orderDesc != desc {
		order = nil
	}
	s.mu.Unlock()

	// The rows of a stored set never change, so sorting needs no lock.
	if order == nil {
		order = orderOf(rows, column, kind, desc)
		s.mu.Lock()
		e.order, e.orderColumn, e.orderDesc = order, column, desc
		s.mu.Unlock()
	}
	return rows, order, nil
}

// sortedPage returns rows [offset, offset+limit) of a set in the order of one of
// its columns.
func (s *resultStore) sortedPage(id string, offset, limit, column int, desc bool) (Page, error) {
	if column == noColumn {
		return Page{}, apperr.New(apperr.CodeValidation, "That column is not in the result.")
	}
	rows, order, err := s.ordered(id, column, desc)
	if err != nil {
		return Page{}, err
	}

	total := len(rows)
	offset = min(max(offset, 0), total)
	end := min(offset+max(limit, 0), total)
	page := make([][]any, 0, end-offset)
	for _, i := range order[offset:end] {
		page = append(page, rows[i])
	}
	return Page{Rows: page, Offset: offset, Total: total, RowIDs: slices.Clone(order[offset:end])}, nil
}
