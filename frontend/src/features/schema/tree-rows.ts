import type { Relation, SchemaNode, Snapshot } from "@/api"

// The rows of the sidebar tree, as a flat list: a schema, its tables and views
// when it is open, their columns (and partitions) when they are open. The
// component only draws them. The rules are the canvas's (Sql.dc.html, "tree"):
// a filter opens every schema, and opens a table only when one of its columns
// matches, showing just the matching columns.

export type RowKind = "schema" | "relation" | "column" | "more"

export interface TreeRow {
  // Stable across renders: `s:schema`, `t:schema.table`.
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
  // For "more": how many rows were left out.
  hidden?: number
}

export interface TreeOptions {
  // The ids of the rows the user opened.
  open: ReadonlySet<string>
  filter: string
  showSystem: boolean
  // The most rows the list holds; more are summarised by one "more" row.
  maxRows?: number
}

export const MAX_ROWS = 500

export const schemaId = (schema: string) => `s:${schema}`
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

// The partitions of a relation, by "schema.name" of the parent.
function childrenOf(schema: SchemaNode, all: Map<string, Relation>) {
  const out = new Map<string, Relation[]>()
  for (const rel of schema.relations) {
    const key = `${rel.parentSchema}.${rel.parent}`
    if (!rel.parent || !all.has(key)) continue
    out.set(key, [...(out.get(key) ?? []), rel])
  }
  return out
}

export function flattenTree(
  snapshot: Snapshot,
  { open, filter, showSystem, maxRows = MAX_ROWS }: TreeOptions,
): TreeRow[] {
  const q = filter.trim().toLowerCase()
  const rows: TreeRow[] = []
  let hidden = 0
  const push = (row: TreeRow) => {
    if (rows.length >= maxRows) hidden++
    else rows.push(row)
  }

  // Every relation by "schema.name", to find the parent of a partition.
  const byName = new Map<string, Relation>()
  for (const sc of snapshot.schemas) {
    for (const rel of sc.relations) byName.set(`${sc.name}.${rel.name}`, rel)
  }

  for (const sc of snapshot.schemas) {
    if (sc.system && !showSystem) continue

    const partitions = childrenOf(sc, byName)
    const columnHits = (rel: Relation) =>
      q ? rel.columns.filter((c) => c.name.toLowerCase().includes(q)) : []
    const nameHit = (rel: Relation) =>
      !q ||
      rel.name.toLowerCase().includes(q) ||
      sc.name.toLowerCase().includes(q)
    const matches = (rel: Relation): boolean =>
      nameHit(rel) ||
      columnHits(rel).length > 0 ||
      (partitions.get(`${sc.name}.${rel.name}`) ?? []).some(matches)

    // A partition hangs under its parent when the parent is in the snapshot.
    const top = sc.relations.filter(
      (rel) => !rel.parent || !byName.has(`${rel.parentSchema}.${rel.parent}`),
    )
    const shown = top.filter(matches)
    if (q && shown.length === 0) continue

    const schemaOpen = q ? true : open.has(schemaId(sc.name))
    push({
      id: schemaId(sc.name),
      kind: "schema",
      depth: 0,
      label: sc.name,
      detail: "",
      hasChildren: sc.relations.length > 0,
      open: schemaOpen,
      canSelect: true,
      schema: sc.name,
    })
    if (!schemaOpen) continue

    const emit = (rel: Relation, depth: number) => {
      const id = relationId(sc.name, rel.name)
      const children = (partitions.get(`${sc.name}.${rel.name}`) ?? []).filter(
        matches,
      )
      const hits = columnHits(rel)
      const isOpen = q ? hits.length > 0 || children.length > 0 : open.has(id)
      push({
        id,
        kind: "relation",
        depth,
        label: rel.name,
        detail: rel.kind,
        hasChildren: rel.columns.length > 0 || children.length > 0,
        open: isOpen,
        canSelect: rel.canSelect,
        schema: sc.name,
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
          schema: sc.name,
        })
      }
      for (const child of children) emit(child, depth + 1)
    }
    for (const rel of shown) emit(rel, 1)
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

// Whether there is no table or view to show: nothing in the schemas that are
// visible. An empty `public` is still "no tables yet".
export function hasNoRelations(snapshot: Snapshot, showSystem: boolean) {
  return snapshot.schemas.every(
    (sc) => (sc.system && !showSystem) || sc.relations.length === 0,
  )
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
