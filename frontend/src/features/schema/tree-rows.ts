import type { Relation, SchemaNode, Snapshot } from "@/api"
import { strings } from "@/shared/strings"

const objectKinds = strings.schema.objectKinds

// The rows of the sidebar tree, as a flat list: the tables and views of one
// schema, then its functions, sequences and enum types. The component only draws
// them. Unlike the canvas (Sql.dc.html, "tree"), the schema is chosen in a
// select and is not a row, and a table does not open to its columns: they are in
// its structure tab. Only a partitioned table opens, to its partitions. The
// filter still searches the columns, and the row says which one matched. There is
// a row for everything, however many: the component draws those on screen.

export type RowKind = "relation" | "object"

export interface TreeRow {
  // Stable across renders: `t:schema.table`.
  id: string
  kind: RowKind
  depth: number
  label: string
  // At the right edge: the kind ("table"), or the column that matched the filter
  // when the name did not ("column email").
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
  // Its place among the rows beside it, those of the same parent, from 1, and
  // how many they are. Assistive technology cannot count what is not drawn.
  position: number
  siblings: number
}

export interface TreeOptions {
  // The ids of the rows the user opened.
  open: ReadonlySet<string>
  filter: string
  // The schema to list.
  schema: string
}

export const relationId = (schema: string, name: string) =>
  `t:${schema}.${name}`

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
      const beside = children.get(rel.parent)
      if (beside) beside.push(rel)
      else children.set(rel.parent, [rel])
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

const nameMatches = (rel: Relation, q: string) =>
  rel.name.toLowerCase().includes(q)

const columnHit = (rel: Relation, q: string) =>
  rel.columns.find((c) => c.name.toLowerCase().includes(q))

// Whether a relation, or one of its partitions, matches the filter by its own
// name or a column's.
function matcher(children: Map<string, Relation[]>, q: string) {
  const matches = (rel: Relation): boolean =>
    !q ||
    nameMatches(rel, q) ||
    columnHit(rel, q) !== undefined ||
    (children.get(rel.name) ?? []).some(matches)
  return matches
}

export function flattenTree(
  snapshot: Snapshot,
  { open, filter, schema }: TreeOptions,
): TreeRow[] {
  const q = filter.trim().toLowerCase()
  const rows: TreeRow[] = []

  const node = snapshot.schemas.find((s) => s.name === schema)
  if (!node) return rows
  const { top, children } = partitionsOf(node)
  const matches = matcher(children, q)

  const relations = top.filter(matches)
  const objects = (node.objects ?? []).filter(objectMatches(q))
  const siblings = relations.length + objects.length

  const emit = (
    rel: Relation,
    depth: number,
    position: number,
    siblings: number,
  ) => {
    const id = relationId(node.name, rel.name)
    const partitions = (children.get(rel.name) ?? []).filter(matches)
    const hasChildren = partitions.length > 0
    const isOpen = hasChildren && (q !== "" || open.has(id))
    const hit = q && !nameMatches(rel, q) ? columnHit(rel, q) : undefined
    rows.push({
      id,
      kind: "relation",
      depth,
      label: rel.name,
      detail: hit ? strings.palette.column(hit.name) : rel.kind,
      hasChildren,
      open: isOpen,
      canSelect: rel.canSelect,
      schema: node.name,
      relation: rel,
      position,
      siblings,
    })
    if (!isOpen) return
    partitions.forEach((child, i) =>
      emit(child, depth + 1, i + 1, partitions.length),
    )
  }
  relations.forEach((rel, i) => emit(rel, 0, i + 1, siblings))

  objects.forEach((o, i) => {
    const label = objectLabel(o)
    rows.push({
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
      position: relations.length + i + 1,
      siblings,
    })
  })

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
