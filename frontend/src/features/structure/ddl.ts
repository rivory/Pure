import type { Definitions, Relation } from "@/api"
import { quoteIdent } from "@/features/schema/tree-rows"
import { needsQuotes } from "@/features/sql/schema-namespace"

export const sqlIdent = (name: string) =>
  needsQuotes(name) ? quoteIdent(name) : name

// A table or view with what the server writes for it in SQL.
export type Described = Omit<Relation, "constraints" | "convertValues"> &
  Omit<Definitions, "convertValues">

type Column = Relation["columns"][number]

// What follows the type of a column, as it is written in CREATE TABLE.
function columnOptions(c: Column): string[] {
  const value = c.identity
    ? `GENERATED ${c.identity.toUpperCase()} AS IDENTITY`
    : c.generated
      ? `GENERATED ALWAYS AS (${c.default}) STORED`
      : c.default
        ? `DEFAULT ${c.default}`
        : ""
  return [value, c.notNull ? "NOT NULL" : ""].filter(Boolean)
}

// The CREATE VIEW or CREATE MATERIALIZED VIEW of a view, from the SELECT the
// server keeps for it, and the indexes of a materialized view.
export function createView(schema: string, rel: Described): string {
  const name = `${sqlIdent(schema)}.${sqlIdent(rel.name)}`
  const kind = rel.kind === "matview" ? "MATERIALIZED VIEW" : "VIEW"
  const indexes = rel.indexes ?? []

  return [
    `CREATE ${kind} ${name} AS\n${rel.definition ?? ""};`,
    ...(indexes.length > 0
      ? ["", ...indexes.map((i) => `${i.definition};`)]
      : []),
  ].join("\n")
}

// The CREATE TABLE of a table, rebuilt from what the catalog says: its columns,
// constraints and indexes. It is close to what pg_dump writes, not identical.
export function createTable(schema: string, rel: Described): string {
  const name = `${sqlIdent(schema)}.${sqlIdent(rel.name)}`
  const constraints = rel.constraints ?? []
  const lines = [
    ...(rel.columns ?? []).map((c) =>
      [sqlIdent(c.name), c.type, ...columnOptions(c)].join(" "),
    ),
    ...constraints.map((c) => `CONSTRAINT ${sqlIdent(c.name)} ${c.definition}`),
  ]
  // An index of a primary key or a unique constraint comes with it.
  const made = new Set(constraints.map((c) => c.name))
  const indexes = (rel.indexes ?? []).filter((i) => !made.has(i.name))

  const notes = [
    rel.parent
      ? `-- A partition of ${sqlIdent(rel.parentSchema ?? schema)}.${sqlIdent(rel.parent)}`
      : "",
    rel.kind === "partitioned" ? "-- The partition key is not shown." : "",
  ]
    .filter(Boolean)
    // A line break in a name would end the comment, and the rest would be SQL.
    .map((note) => note.replace(/[\r\n]+/g, " "))

  return [
    ...notes,
    `CREATE TABLE ${name} (\n${lines.map((l) => `    ${l}`).join(",\n")}\n);`,
    ...(indexes.length > 0
      ? ["", ...indexes.map((i) => `${i.definition};`)]
      : []),
  ].join("\n")
}
