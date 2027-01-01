import type { Relation, Snapshot } from "@/api"
import { sqlIdent } from "@/features/structure/ddl"

// The tables of a database and the foreign keys between them, built from the
// snapshot. Pure functions: the components only draw what they return.

export interface GraphTable {
  id: string
  schema: string
  name: string
  // The name to show: with the schema when several schemas have tables.
  label: string
  columns: Relation["columns"]
  // The columns of the primary key.
  key: string[]
  canSelect: boolean
  // For a partition: the id of the table it is part of, which has the keys.
  parent?: string
}

export interface Link {
  id: string
  // The name of the constraint.
  name: string
  from: GraphTable
  to: GraphTable
  fromColumns: string[]
  toColumns: string[]
  onDelete: string
  indexed: boolean
}

// Shows the details of a link. The opener gets the focus back afterwards.
export type OnLink = (link: Link, opener: HTMLElement) => void

export interface Graph {
  tables: ReadonlyMap<string, GraphTable>
  links: readonly Link[]
  // By table id. A table that points to itself has the link in both.
  out: ReadonlyMap<string, Link[]>
  into: ReadonlyMap<string, Link[]>
}

export const tableId = (schema: string, table: string) =>
  JSON.stringify([schema, table])

const isTable = (kind: string) => kind === "table" || kind === "partitioned"

// Only a table can have foreign keys, and the system schemas are left out.
export function hasRelations(
  snapshot: Snapshot | undefined,
  schema: string,
  kind: string,
): boolean {
  const node = snapshot?.schemas.find((s) => s.name === schema)
  return !!node && !node.system && isTable(kind)
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function push<T>(map: Map<string, T[]>, key: string, value: T) {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

export function buildGraph(snapshot: Snapshot): Graph {
  const schemas = snapshot.schemas
    .filter((s) => !s.system)
    .map((s) => ({
      name: s.name,
      tables: s.relations.filter((r) => isTable(r.kind)),
    }))
    .filter((s) => s.tables.length > 0)

  const tables = new Map<string, GraphTable>()
  for (const s of schemas) {
    for (const rel of s.tables) {
      const id = tableId(s.name, rel.name)
      tables.set(id, {
        id,
        schema: s.name,
        name: rel.name,
        label: schemas.length > 1 ? `${s.name}.${rel.name}` : rel.name,
        columns: rel.columns,
        key: rel.constraints?.find((c) => c.kind === "primary")?.columns ?? [],
        canSelect: rel.canSelect,
        ...(rel.parent
          ? { parent: tableId(rel.parentSchema || s.name, rel.parent) }
          : {}),
      })
    }
  }

  const links: Link[] = []
  for (const key of snapshot.foreignKeys ?? []) {
    // The key of a partition repeats the one of its table.
    if (key.inherited) continue
    const from = tables.get(tableId(key.fromSchema, key.fromTable))
    const to = tables.get(tableId(key.toSchema, key.toTable))
    if (!from || !to) continue
    links.push({
      id: JSON.stringify([key.fromSchema, key.fromTable, key.name]),
      name: key.name,
      from,
      to,
      fromColumns: key.fromColumns,
      toColumns: key.toColumns,
      onDelete: key.onDelete,
      indexed: key.indexed,
    })
  }
  links.sort(
    (a, b) => compare(a.from.label, b.from.label) || compare(a.name, b.name),
  )

  const out = new Map<string, Link[]>()
  const into = new Map<string, Link[]>()
  for (const link of links) {
    push(out, link.from.id, link)
    push(into, link.to.id, link)
  }

  return { tables, links, out, into }
}

// The links of a table: those it points out with, and those that point to it.
export function neighbours(graph: Graph, id: string) {
  return { out: graph.out.get(id) ?? [], into: graph.into.get(id) ?? [] }
}

// The table with the most links, the first by name of equals. Undefined when
// the database has no foreign keys.
export function mostLinked(graph: Graph): GraphTable | undefined {
  let best: GraphTable | undefined
  let most = 0
  for (const table of graph.tables.values()) {
    const { out, into } = neighbours(graph, table.id)
    const count = out.length + into.length
    if (
      count > most ||
      (best && count === most && compare(table.label, best.label) < 0)
    ) {
      best = table
      most = count
    }
  }
  return best
}

// The tables with a text in their name, those that start with it first. A
// partition without keys of its own is left out: its table is there.
export function findTables(graph: Graph, needle: string): GraphTable[] {
  const q = needle.trim().toLowerCase()
  const starts = (t: GraphTable) =>
    Number(
      t.name.toLowerCase().startsWith(q) || t.label.toLowerCase().startsWith(q),
    )
  return [...graph.tables.values()]
    .filter((t) => !t.parent || graph.out.has(t.id) || graph.into.has(t.id))
    .filter((t) => t.label.toLowerCase().includes(q))
    .sort((a, b) => starts(b) - starts(a) || compare(a.label, b.label))
}

// One end of a link: orders.user_id, or places (country, city).
export const endText = (table: GraphTable, columns: string[]) =>
  columns.length === 1
    ? `${table.label}.${columns[0]}`
    : `${table.label} (${columns.join(", ")})`

const tableSql = (t: GraphTable) => `${sqlIdent(t.schema)}.${sqlIdent(t.name)}`

// The condition that joins the two tables of a link, by the names they have in
// the query.
const onSql = (link: Link, child: string, parent: string) =>
  link.toColumns
    .map(
      (column, i) =>
        `${parent}.${sqlIdent(column)} = ${child}.${sqlIdent(link.fromColumns[i])}`,
    )
    .join("\n  AND ")

// The SELECT that joins the two tables of a link. The tables are written with
// their schema, so that the search_path cannot pick others. Two tables of the
// same name (a table that points to itself) are told apart by an alias.
export function joinSql(link: Link): string {
  const { from, to } = link
  const alias = from.name === to.name
  const child = alias ? "child" : sqlIdent(from.name)
  const parent = alias ? "parent" : sqlIdent(to.name)

  return [
    "SELECT *",
    `FROM ${tableSql(from)}${alias ? " AS child" : ""}`,
    `JOIN ${tableSql(to)}${alias ? " AS parent" : ""}`,
    `  ON ${onSql(link, child, parent)};`,
  ].join("\n")
}

// The SELECT that joins a chain of tables, each to the one before it. A table
// with the name of another one (in another schema) gets an alias.
export function pathSql(
  tables: readonly GraphTable[],
  links: readonly Link[],
): string {
  const used = new Set(tables.map((t) => t.name))
  const seen = new Set<string>()
  const names = tables.map((t) => {
    if (!seen.has(t.name)) {
      seen.add(t.name)
      return { sql: tableSql(t), name: sqlIdent(t.name) }
    }
    // Short enough for the 63 bytes of a name, whatever the letters.
    const base = [...t.name].slice(0, 14).join("")
    let n = 2
    while (used.has(`${base}_${n}`)) n++
    used.add(`${base}_${n}`)
    const alias = sqlIdent(`${base}_${n}`)
    return { sql: `${tableSql(t)} AS ${alias}`, name: alias }
  })

  const lines = ["SELECT *", `FROM ${names[0].sql}`]
  links.forEach((link, i) => {
    const before = names[i].name
    const next = names[i + 1].name
    const down = link.from.id === tables[i].id
    lines.push(
      `JOIN ${names[i + 1].sql}`,
      `  ON ${down ? onSql(link, before, next) : onSql(link, next, before)}`,
    )
  })
  return `${lines.join("\n")};`
}
