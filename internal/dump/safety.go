package dump

import (
	"fmt"
	"regexp"
	"strconv"
)

// A dump as SQL is run by psql, which has commands of its own, and those can
// start any program. Before these releases a hostile server could put such
// commands in the dump, and psql ran them when the file was restored.
//
// The first fix was in 17.6, 16.10, 15.14, 14.19 and 13.22 (CVE-2025-8714 and
// CVE-2025-8715), but it left a way in by \unrestrict, closed on 2026-08-13 in
// the releases below (CVE-2026-18408). That last fix is in psql, the one before
// in both programs, so both have to be new enough. Version 13 ended at 13.23,
// without it. Version 19 came out after it.
//
// For 18 it is 18.7 and not 18.6: a pg_dump before it could put the SQL of another
// user in a dump, through the name of a constraint (CVE-2026-116318).
//
// Source: https://www.postgresql.org/support/security/CVE-2026-18408/ and the
// release notes, such as https://www.postgresql.org/docs/release/14.24/.
//
// An archive does not go through psql: both advisories have pg_restore affected
// by the commands of psql only when it writes SQL and not to a database.
var firstSafe = map[int]int{14: 24, 15: 19, 16: 15, 17: 11, 18: 7, 19: 0}

const oldestSafe, newestListed = 14, 19

var minorVersion = regexp.MustCompile(`^\d+\.(\d+)`)

// minor is the 16 of "14.16", and -1 for "18beta1", which came before 18.0.
func (t Tool) minor() int {
	m := minorVersion.FindStringSubmatch(t.Version)
	if m == nil {
		return -1
	}
	n, _ := strconv.Atoi(m[1])
	return n
}

// safe reports whether the program has the fixes above.
func (t Tool) safe() bool {
	minor, listed := firstSafe[t.Major]
	return t.Major > newestListed || listed && t.minor() >= minor
}

// safeFrom is the first release with the fixes that follows the program.
func (t Tool) safeFrom() string {
	major := max(t.Major, oldestSafe)
	return fmt.Sprintf("%d.%d", major, firstSafe[major])
}
