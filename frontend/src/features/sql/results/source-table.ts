import type { ResultSet, Snapshot } from "@/api"
import { needsQuotes } from "../schema-namespace"

const quoted = (name: string) =>
  needsQuotes(name) ? `"${name.replaceAll('"', '""')}"` : name

// The name, as SQL, of the table all the columns of a result were read from, or
// "" when there is none: several tables, an expression, or a column renamed,
// which an INSERT into the table would not find.
export function sourceTable(
  snapshot: Snapshot | undefined,
  columns: ResultSet["columns"],
): string {
  const oid = columns[0]?.tableOid
  if (!snapshot || !oid || columns.some((c) => c.tableOid !== oid)) return ""

  for (const schema of snapshot.schemas) {
    const table = schema.relations.find((r) => r.oid === oid)
    if (!table) continue
    const names = new Set(table.columns.map((c) => c.name))
    return columns.every((c) => names.has(c.name))
      ? `${quoted(schema.name)}.${quoted(table.name)}`
      : ""
  }
  return ""
}

// The bare name of a table that sourceTable wrote, for a file name.
export function bareName(table: string): string {
  const [, quoted, plain] = /(?:"((?:[^"]|"")*)"|([^.]*))$/.exec(table) ?? []
  return quoted?.replaceAll('""', '"') ?? plain ?? ""
}
