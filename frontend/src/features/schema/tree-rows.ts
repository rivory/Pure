import type { Relation, SchemaNode, Snapshot } from "@/api"
import { strings } from "@/shared/strings"

const objectKinds = strings.schema.objectKinds

// The rows of the sidebar tree, as a flat list: the tables and views of one
// schema, their columns (and partitions) when they are open, then its
// functions, sequences and enum types. The component only
// draws them. The rules are the canvas's (Sql.dc.html, "tree"), except that the
// schema is chosen in a select and is not a row: a filter opens a table only
// when one of its columns matches, showing just the matching columns.

export type RowKind = "relation" | "column" | "object" | "more"

export interface TreeRow {
  // Stable across renders: `t:schema.table`.
  id: string
  kind: RowKind
  depth: number
  label: string
  // At the right edge: the kind of a relation ("table"), the type of a column
  // ("integer, key").
  detail: string
  hasChildren: boolean
  open: boolean
  // False for a table the role may not read.
  canSelect: boolean
  schema: string
  // The relation, for rows that are one.
  relation?: Relation
  // For an object: its name without the argument types of the label.
  name?: string
  // For "more": how many rows were left out.
  hidden?: number
}

export interface TreeOptions {
  // The ids of the rows the user opened.
  open: ReadonlySet<string>
  filter: string
  // The schema to list.
  schema: string
  // The most rows the list holds; more are summarised by one "more" row.
  maxRows?: number
}

export const MAX_ROWS = 500

export const relationId = (schema: string, name: string) =>
  `t:${schema}.${name}`

// The names of the columns that are part of the primary key.
function keyColumns(rel: Relation): Set<string> {
  const keys = new Set<string>()
  for (const c of rel.constraints) {
    if (c.kind === "primary") c.columns.forEach((col) => keys.add(col))
  }
  return keys
}

// The partitions in a schema of each table of that schema, by parent name. A
// partition whose parent is in another schema is listed on its own.
function partitionsOf(schema: SchemaNode) {
  const names = new Set(schema.relations.map((r) => r.name))
  const children = new Map<string, Relation[]>()
  const top: Relation[] = []
  for (const rel of schema.relations) {
    if (
      rel.parent &&
      rel.parentSchema === schema.name &&
      names.has(rel.parent)
    ) {
      children.set(rel.parent, [...(children.get(rel.parent) ?? []), rel])
    } else {
      top.push(rel)
    }
  }
  return { top, children }
}

type SchemaObject = SchemaNode["objects"][number]

const takesArgs = (kind: string) =>
  kind === "function" || kind === "procedure" || kind === "aggregate"

// How an object is shown: a function with its argument types, so overloads
// can be told apart.
export const objectLabel = (o: SchemaObject) =>
  takesArgs(o.kind) ? `${o.name}(${(o.args ?? []).join(", ")})` : o.name

const objectMatches = (q: string) => (o: SchemaObject) =>
  !q || objectLabel(o).toLowerCase().includes(q)

const columnHits = (rel: Relation, q: string) =>
  q ? rel.columns.filter((c) => c.name.toLowerCase().includes(q)) : []

// Whether a relation, or one of its partitions, matches the filter by its own
// name or a column's.
function matcher(children: Map<string, Relation[]>, q: string) {
  const matches = (rel: Relation): boolean =>
    !q ||
    rel.name.toLowerCase().includes(q) ||
    columnHits(rel, q).length > 0 ||
    (children.get(rel.name) ?? []).some(matches)
  return matches
}

export function flattenTree(
  snapshot: Snapshot,
  { open, filter, schema, maxRows = MAX_ROWS }: TreeOptions,
): TreeRow[] {
  const q = filter.trim().toLowerCase()
  const rows: TreeRow[] = []
  let hidden = 0
  const push = (row: TreeRow) => {
    if (rows.length >= maxRows) hidden++
    else rows.push(row)
  }

  const node = snapshot.schemas.find((s) => s.name === schema)
  if (!node) return rows
  const { top, children } = partitionsOf(node)
  const matches = matcher(children, q)

  const emit = (rel: Relation, depth: number) => {
    const id = relationId(node.name, rel.name)
    const partitions = (children.get(rel.name) ?? []).filter(matches)
    const hits = columnHits(rel, q)
    const isOpen = q ? hits.length > 0 || partitions.length > 0 : open.has(id)
    push({
      id,
      kind: "relation",
      depth,
      label: rel.name,
      detail: rel.kind,
      hasChildren: rel.columns.length > 0 || partitions.length > 0,
      open: isOpen,
      canSelect: rel.canSelect,
      schema: node.name,
      relation: rel,
    })
    if (!isOpen) return

    const keys = keyColumns(rel)
    for (const col of q ? hits : rel.columns) {
      push({
        id: `${id}.${col.name}`,
        kind: "column",
        depth: depth + 1,
        label: col.name,
        detail: keys.has(col.name) ? `${col.type}, key` : col.type,
        hasChildren: false,
        open: false,
        canSelect: rel.canSelect,
        schema: node.name,
      })
    }
    for (const child of partitions) emit(child, depth + 1)
  }
  for (const rel of top.filter(matches)) emit(rel, 0)

  for (const o of (node.objects ?? []).filter(objectMatches(q))) {
    const label = objectLabel(o)
    push({
      id: `o:${node.name}.${o.kind}:${label}`,
      kind: "object",
      depth: 0,
      label,
      detail: objectKinds[o.kind] ?? o.kind,
      hasChildren: false,
      open: false,
      canSelect: true,
      schema: node.name,
      name: o.name,
    })
  }

  if (hidden > 0) {
    rows.push({
      id: "more",
      kind: "more",
      depth: 0,
      label: "",
      detail: "",
      hasChildren: false,
      open: false,
      canSelect: true,
      schema: "",
      hidden,
    })
  }

  return rows
}

export interface SchemaOption {
  name: string
  system: boolean
  // Tables and views in it.
  count: number
}

// What the schema select lists: the schemas, the system ones only when asked
// for and after the others.
export function schemaOptions(
  snapshot: Snapshot,
  showSystem: boolean,
): SchemaOption[] {
  return snapshot.schemas
    .filter((s) => showSystem || !s.system)
    .map((s) => ({
      name: s.name,
      system: s.system,
      count: s.relations.length,
    }))
    .sort((a, b) => Number(a.system) - Number(b.system))
}

// The schema to show: the one chosen if it is still there, else public if it
// has tables, else the first that has some, else public, else the first.
export function shownSchema(
  options: SchemaOption[],
  chosen: string | undefined,
): string {
  const names = options.map((o) => o.name)
  if (chosen !== undefined && names.includes(chosen)) return chosen

  const user = options.filter((o) => !o.system)
  const publicOne = user.find((o) => o.name === "public")
  if (publicOne && publicOne.count > 0) return publicOne.name
  return (
    user.find((o) => o.count > 0)?.name ?? publicOne?.name ?? names[0] ?? ""
  )
}

// How many tables and objects of the other schemas in the select match the
// filter, so the tree can say where else to look.
export function matchesElsewhere(
  snapshot: Snapshot,
  schema: string,
  filter: string,
  showSystem: boolean,
): { schema: string; count: number }[] {
  const q = filter.trim().toLowerCase()
  if (!q) return []
  return snapshot.schemas
    .filter((s) => s.name !== schema && (showSystem || !s.system))
    .map((s) => ({
      schema: s.name,
      count:
        s.relations.filter(matcher(new Map(), q)).length +
        (s.objects ?? []).filter(objectMatches(q)).length,
    }))
    .filter((m) => m.count > 0)
}

// The first few tables and views of the schemas that are not system ones, as
// they are written in a query: "orders" in public, "shop.orders" elsewhere.
export function relationNames(snapshot: Snapshot): string[] {
  const names: string[] = []
  for (const sc of snapshot.schemas) {
    if (sc.system) continue
    for (const rel of sc.relations) {
      names.push(sc.name === "public" ? rel.name : `${sc.name}.${rel.name}`)
    }
  }
  return names
}

// A name quoted for SQL: every identifier in double quotes.
export function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

// The query that shows the first rows of a table.
export function browseSql(schema: string, table: string): string {
  return `select * from ${quoteIdent(schema)}.${quoteIdent(table)} limit 100;`
}
