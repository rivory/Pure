package query

import (
	"strconv"
	"strings"
)

// maxMatches is the most cells a search lists: beyond that the user has to type
// more of what they are after.
const maxMatches = 10_000

// Match is a cell holding the text searched for.
type Match struct {
	// Row is its place among the rows, in the order asked for.
	Row    int `json:"row"`
	Column int `json:"column"`
}

// Found is what a search gives.
type Found struct {
	Matches []Match `json:"matches"`
	// More says there were matches past the ones listed.
	More bool `json:"more"`
}

func (s *resultStore) find(id, needle string, column int, desc bool) (Found, error) {
	rows, order, err := s.ordered(id, column, desc)
	if err != nil {
		return Found{}, err
	}

	found := Found{Matches: []Match{}}
	needle = strings.ToLower(needle)
	if needle == "" {
		return found, nil
	}
	for at := range rows {
		row := rows[at]
		if order != nil {
			row = rows[order[at]]
		}
		for c, v := range row {
			// NULL is the absence of a value, not a text to find.
			if v == nil || !strings.Contains(strings.ToLower(searchText(v)), needle) {
				continue
			}
			if len(found.Matches) == maxMatches {
				found.More = true
				return found, nil
			}
			found.Matches = append(found.Matches, Match{Row: at, Column: c})
		}
	}
	return found, nil
}

// searchText is a value as the screen writes it.
func searchText(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case bool:
		return strconv.FormatBool(x)
	case int64:
		return strconv.FormatInt(x, 10)
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64)
	case []any:
		parts := make([]string, len(x))
		for i, e := range x {
			if e == nil {
				parts[i] = "NULL"
			} else {
				parts[i] = searchText(e)
			}
		}
		return "{" + strings.Join(parts, ",") + "}"
	}
	return ""
}
