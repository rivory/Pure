import type { Snapshot } from "@/api"

export interface FoundRelation {
  schema: string
  name: string
  kind: string
  canSelect: boolean
  // The column that matched, when the name did not.
  column?: string
}

// The tables and views a text is in, by their name (with or without the schema)
// or a column's. The system schemas are left out. Names that start with it come
// first, then names that hold it, then those found by a column.
export function findRelations(
  snapshot: Snapshot,
  needle: string,
  limit = 20,
): FoundRelation[] {
  const q = needle.trim().toLowerCase()
  if (!q) return []

  const ranked: [number, FoundRelation][] = []
  for (const schema of snapshot.schemas) {
    if (schema.system) continue
    for (const rel of schema.relations) {
      const name = rel.name.toLowerCase()
      const full = `${schema.name.toLowerCase()}.${name}`
      const column = rel.columns.find((c) => c.name.toLowerCase().includes(q))
      const rank =
        name.startsWith(q) || full.startsWith(q)
          ? 0
          : full.includes(q)
            ? 1
            : column
              ? 2
              : -1
      if (rank < 0) continue
      ranked.push([
        rank,
        {
          schema: schema.name,
          name: rel.name,
          kind: rel.kind,
          canSelect: rel.canSelect,
          ...(rank === 2 ? { column: column?.name } : {}),
        },
      ])
    }
  }

  return ranked
    .sort(([a], [b]) => a - b)
    .slice(0, limit)
    .map(([, found]) => found)
}
