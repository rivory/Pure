package dump

import (
	"strings"
	"testing"
)

func TestOutput(t *testing.T) {
	for _, tc := range []struct {
		name, text     string
		table          string
		tables         int
		warned, reason string
	}{
		{
			name: "progress", table: `public.Order "items"`, tables: 2,
			text: "pg_dump: last built-in OID is 16383\npg_dump: reading user-defined tables\n" +
				"pg_dump: dumping contents of table \"public.users\"\npg_dump: dumping contents of table \"public.Order \"items\"\"\n" +
				"pg_dump: creating INDEX \"public.i\"\n",
			reason: "pg_dump: last built-in OID is 16383\npg_dump: reading user-defined tables\n" +
				"pg_dump: dumping contents of table \"public.users\"\npg_dump: dumping contents of table \"public.Order \"items\"\"\n" +
				"pg_dump: creating INDEX \"public.i\"",
		},
		{
			name: "an error and what follows it",
			text: "pg_dump: reading schemas\npg_dump: error: query failed: ERROR:  permission denied for table t\n" +
				"pg_dump: detail: Query was: LOCK TABLE public.t\nIN ACCESS SHARE MODE",
			reason: "pg_dump: error: query failed: ERROR:  permission denied for table t\npg_dump: detail: Query was: LOCK TABLE public.t",
		},
		{
			name:   "version 11",
			text:   "pg_dump: reading schemas\r\npg_dump: [archiver (db)] connection to database \"x\" failed: FATAL:  no\r\n",
			reason: "pg_dump: [archiver (db)] connection to database \"x\" failed: FATAL:  no",
		},
		{
			name:   "not pg_dump's own words",
			text:   "sh: docker: command not found",
			reason: "sh: docker: command not found",
		},
		{
			name: "warnings", table: "public.b", tables: 2,
			text: "pg_dump: dumping contents of table \"public.a\"\n" +
				"pg_dump: warning: there are circular foreign-key constraints on this table:\npg_dump: detail: employees\n" +
				"pg_dump: hint: You might not be able to restore the dump\npg_dump: dumping contents of table \"public.b\"\n",
			warned: "pg_dump: warning: there are circular foreign-key constraints on this table:\npg_dump: detail: employees\n" +
				"pg_dump: hint: You might not be able to restore the dump",
			reason: "-",
		},
		{
			name:   "warnings of version 13",
			text:   "pg_dump: warning: there are circular foreign-key constraints on this table:\n  employees\nYou might not be able to restore\npg_dump: saving\n",
			warned: "pg_dump: warning: there are circular foreign-key constraints on this table:\n  employees\nYou might not be able to restore",
			reason: "-",
		},
		{
			name:   "no password",
			text:   "could not parse postgres://u:hunter2@h/db",
			reason: "could not parse postgres://u:[redacted]@h/db",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			out := &output{}
			for rest := tc.text; rest != ""; {
				n := min(7, len(rest))
				if w, err := out.Write([]byte(rest[:n])); w != n || err != nil {
					t.Fatal(w, err)
				}
				rest = rest[n:]
			}
			if table, tables := out.at(); table != tc.table || tables != tc.tables {
				t.Errorf("at %q, %d, want %q, %d", table, tables, tc.table, tc.tables)
			}
			if got := out.warned(); got != tc.warned {
				t.Errorf("warned = %q, want %q", got, tc.warned)
			}
			if got := out.reason(); got != tc.reason && tc.reason != "-" {
				t.Errorf("reason = %q, want %q", got, tc.reason)
			}
		})
	}
}

// A program that is not pg_dump can write anything.
func TestOutputIsBounded(t *testing.T) {
	out := &output{}
	_, _ = out.Write([]byte(strings.Repeat("x", 1<<20)))
	_, _ = out.Write([]byte("\n" + strings.Repeat("pg_dump: error: again\n", 1000)))
	if n := len(out.reason()); n > maxLines*maxLineSize {
		t.Errorf("%d bytes kept", n)
	}
}
