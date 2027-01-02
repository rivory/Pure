package dump

import (
	"bytes"
	"regexp"
	"strings"
	"sync"

	"pureSQL/internal/logx"
)

// output reads what pg_dump --verbose writes to its error stream: where it is,
// its warnings and its errors. It is safe for concurrent use.
type output struct {
	mu   sync.Mutex // guards the fields below
	rest []byte     // the start of a line whose end has not come
	// table is the one whose rows are being written, and tables how many were
	// begun.
	table  string
	tables int
	// warnings are the lines of the warnings, problems those from the first
	// error on, and last the last ones of any kind.
	warnings, problems, last []string
	// inWarning: the lines that follow a warning explain it.
	inWarning bool
}

// The most that is kept of each.
const (
	maxLines    = 40
	maxLineSize = 4096
	lastLines   = 5
)

var (
	// pg_dump: dumping contents of table "public.orders"
	contents = regexp.MustCompile(`dumping contents of table "(.+)"$`)
	// Since version 12: "pg_dump: error: ...". Before, the program in brackets.
	problem = regexp.MustCompile(`^\S*pg_dump(\.exe)?: (error:|fatal:|\[.*\] )|ERROR:|FATAL:`)
	warning = regexp.MustCompile(`^\S*pg_dump(\.exe)?: warning:|^WARNING:`)
	// What explains a warning has one of these, or before version 14 no name of
	// the program.
	more  = regexp.MustCompile(`^\S*pg_dump(\.exe)?: (detail|hint):`)
	named = regexp.MustCompile(`^\S*pg_dump(\.exe)?: `)
)

func (o *output) Write(p []byte) (int, error) {
	o.mu.Lock()
	defer o.mu.Unlock()

	n := len(p)
	for {
		line, after, ok := bytes.Cut(p, []byte("\n"))
		if room := maxLineSize - len(o.rest); len(line) > room {
			line = line[:room]
		}
		o.rest = append(o.rest, line...)
		if !ok {
			return n, nil
		}
		o.line(strings.ToValidUTF8(strings.TrimRight(string(o.rest), "\r"), "?"))
		o.rest, p = o.rest[:0], after
	}
}

func (o *output) line(s string) {
	if s == "" {
		return
	}
	if o.last = append(o.last, s); len(o.last) > lastLines {
		o.last = o.last[1:]
	}
	switch {
	case len(o.problems) > 0 || problem.MatchString(s):
		o.problems = add(o.problems, s)
		return
	case warning.MatchString(s):
		o.inWarning = true
	case named.MatchString(s) && !more.MatchString(s):
		o.inWarning = false
	}
	if o.inWarning {
		o.warnings = add(o.warnings, s)
		return
	}
	if m := contents.FindStringSubmatch(s); m != nil {
		o.table = m[1]
		o.tables++
	}
}

func add(lines []string, s string) []string {
	if len(lines) == maxLines {
		return lines
	}
	return append(lines, s)
}

func (o *output) at() (table string, tables int) {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.table, o.tables
}

func (o *output) warned() string {
	o.mu.Lock()
	defer o.mu.Unlock()
	return logx.Redact(strings.Join(o.warnings, "\n"))
}

// reason is what pg_dump said when it failed, in its own words.
func (o *output) reason() string {
	o.mu.Lock()
	defer o.mu.Unlock()
	lines := o.problems
	if len(lines) == 0 {
		lines = o.last
		if len(o.rest) > 0 {
			lines = append(lines[:len(lines):len(lines)], strings.ToValidUTF8(string(o.rest), "?"))
		}
	}
	return logx.Redact(strings.Join(lines, "\n"))
}
