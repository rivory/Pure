// Package tableaction renames, empties, drops and refreshes one table or view,
// each in a transaction of its own on a connection of its own.
package tableaction

import (
	"strings"

	"pureSQL/internal/apperr"
	"pureSQL/internal/schema"

	"github.com/jackc/pgx/v5"
)

// The actions.
const (
	Rename  = "rename"
	Empty   = "empty"
	Drop    = "drop"
	Refresh = "refresh"
)

// maxName is how long a name can be, in bytes. PostgreSQL cuts a longer one.
const maxName = 63

// Spec is an action on a table or view as the user saw it in the tree. Database
// is "" for the connection's own.
type Spec struct {
	ConnectionUUID string `json:"connectionUuid"`
	Database       string `json:"database"`
	Action         string `json:"action"`
	// OID and Kind (see schema.Relation) are checked before anything is done:
	// another table can have the name by now.
	OID    uint32 `json:"oid"`
	Kind   string `json:"kind"`
	Schema string `json:"schema"`
	Name   string `json:"name"`
	// NewName is for Rename.
	NewName string `json:"newName"`
	// Dependents is what the user agreed to lose as well, as Result gave it. Any
	// makes it CASCADE, which is refused when it would take anything else.
	Dependents []string `json:"dependents"`
	// Confirmed says the user agreed to write to production.
	Confirmed bool `json:"confirmed"`
}

// kinds has, for each kind of relation, how the catalog and SQL write it.
var kinds = map[string]struct{ relkind, sql string }{
	schema.KindTable:       {"r", "TABLE"},
	schema.KindPartitioned: {"p", "TABLE"},
	schema.KindView:        {"v", "VIEW"},
	schema.KindMatView:     {"m", "MATERIALIZED VIEW"},
	schema.KindForeign:     {"f", "FOREIGN TABLE"},
}

func invalid(message string) error { return apperr.New(apperr.CodeValidation, message) }

// SQL is the statement of an action, or why there is none.
func (s Spec) SQL() (string, error) {
	kind, ok := kinds[s.Kind]
	if !ok || s.Name == "" {
		return "", invalid("This is not a table or a view.")
	}
	// PostgreSQL keeps the names that start with pg_ for itself.
	if s.Schema == "" || strings.HasPrefix(s.Schema, "pg_") || s.Schema == "information_schema" {
		return "", invalid("The system schemas cannot be changed here.")
	}
	name := pgx.Identifier{s.Schema, s.Name}.Sanitize()
	cascade := ""
	if len(s.Dependents) > 0 {
		cascade = " CASCADE"
	}

	switch s.Action {
	case Rename:
		switch {
		case s.NewName == "":
			return "", invalid("Type the new name.")
		case s.NewName == s.Name:
			return "", invalid("This is the name it has.")
		case len(s.NewName) > maxName:
			return "", invalid("PostgreSQL keeps 63 bytes of a name, and this one is longer.")
		case strings.ContainsRune(s.NewName, 0):
			return "", invalid("A name cannot have this character.")
		}
		return "ALTER " + kind.sql + " " + name + " RENAME TO " + pgx.Identifier{s.NewName}.Sanitize() + ";", nil
	case Empty:
		switch s.Kind {
		case schema.KindTable:
			// Without ONLY the tables that inherit from it would be emptied too.
			return "TRUNCATE TABLE ONLY " + name + cascade + ";", nil
		case schema.KindPartitioned:
			return "TRUNCATE TABLE " + name + cascade + ";", nil
		}
		return "", invalid("Only a table of this database can be emptied.")
	case Drop:
		return "DROP " + kind.sql + " " + name + cascade + ";", nil
	case Refresh:
		if s.Kind == schema.KindMatView {
			return "REFRESH MATERIALIZED VIEW " + name + ";", nil
		}
		return "", invalid("Only a materialized view can be refreshed.")
	}
	return "", invalid("There is no such action.")
}
