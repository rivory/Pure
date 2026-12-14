import type { Completion } from "@codemirror/autocomplete"
import type { SQLNamespace } from "@codemirror/lang-sql"
import type { Relation, Snapshot } from "@/api"
import { quoteIdent } from "@/features/schema/tree-rows"

// What the editor completes from: the schemas, their tables and views, and the
// columns, in the shape lang-sql reads. It adds the schema-qualified names, the
// short names of the default schema and the aliases of a statement.

// Words PostgreSQL does not take as a table or column name without quotes.
const RESERVED = new Set(
  `all analyse analyze and any array as asc asymmetric authorization binary both
  case cast check collate collation column concurrently constraint create cross
  current_catalog current_date current_role current_schema current_time
  current_timestamp current_user default deferrable desc distinct do else end
  except false fetch for foreign freeze from full grant group having ilike in
  initially inner intersect into is isnull join lateral leading left like limit
  localtime localtimestamp natural not notnull null offset on only or order
  outer overlaps placing primary references returning right select session_user
  similar some symmetric system_user table tablesample then to trailing true
  union unique user using variadic verbose when where window with`.split(/\s+/),
)

export const needsQuotes = (name: string) =>
  !/^[a-z_][a-z0-9_$]*$/.test(name) || RESERVED.has(name)

function option(name: string, type: string, detail?: string): Completion {
  return {
    label: name,
    type,
    detail,
    ...(needsQuotes(name) ? { apply: quoteIdent(name) } : {}),
  }
}

// lang-sql reads a dot in a key as a level of the namespace.
const key = (name: string) => name.replaceAll(".", "\\.")

function relationNode(rel: Relation): SQLNamespace {
  return {
    self: {
      ...option(rel.name, "type", rel.kind),
      // Partitions come after the tables they are part of.
      ...(rel.parent ? { boost: -1 } : {}),
    },
    children: rel.columns.map((c) => option(c.name, "property", c.type)),
  }
}

// The system schemas are left out, except the one the sidebar shows.
export function schemaNamespace(
  snapshot: Snapshot,
  shown: string,
): SQLNamespace {
  return Object.fromEntries(
    snapshot.schemas
      .filter((s) => !s.system || s.name === shown)
      .map((s) => [
        key(s.name),
        {
          self: option(s.name, "namespace", "schema"),
          children: Object.fromEntries(
            s.relations.map((r) => [key(r.name), relationNode(r)]),
          ),
        },
      ]),
  )
}
