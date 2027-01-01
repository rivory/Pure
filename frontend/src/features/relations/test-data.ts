import type { Snapshot } from "@/api"
import { makeSnapshot } from "@/test/fixtures"

type Key = Snapshot["foreignKeys"][number]

// A foreign key written "orders.user_id > users.id", with several columns as
// "a.x,y > b.x,y" and a schema as "sales/orders.user_id".
export function makeKey(link: string, more: Partial<Key> = {}): Key {
  const end = (text: string) => {
    const [, schema = "public", table, columns] =
      /^(?:(.+)\/)?([^.]+)\.(.+)$/.exec(text.trim()) ?? []
    return { schema, table, columns: columns.split(",") }
  }
  const [from, to] = link.split(">").map(end)

  return {
    name: `${from.table}_${from.columns.join("_")}_fkey`,
    fromSchema: from.schema,
    fromTable: from.table,
    fromColumns: from.columns,
    toSchema: to.schema,
    toTable: to.table,
    toColumns: to.columns,
    onDelete: "no action",
    indexed: true,
    inherited: false,
    ...more,
  }
}

export function makeLinked(
  schemas: Parameters<typeof makeSnapshot>[0],
  foreignKeys: Key[],
  database = "shop",
): Snapshot {
  return { ...makeSnapshot(schemas, database), foreignKeys } as Snapshot
}

// A made-up database: a few tables much pointed to, chains, cycles, tables that
// point to themselves and two keys between the same tables. The same numbers
// give the same database.
export function makeSchema(count: number, seed = 1): Snapshot {
  let state = seed * 7919
  const random = (below: number) => {
    state = (state * 1103515245 + 12345) % 2147483648
    return Math.floor((state / 2147483648) * below)
  }
  const name = (i: number) => `table_${i}`
  const columns = Array.from({ length: count }, () => ["id"])
  const keys: Key[] = []
  const link = (from: number, to: number) => {
    const column = `ref_${columns[from].length}`
    columns[from].push(column)
    keys.push(makeKey(`${name(from)}.${column} > ${name(to)}.id`))
  }
  for (let i = 1; i < count; i++) {
    // Now and then a new group starts.
    if (i % 13 === 12) continue
    link(i, random(3) === 0 ? 0 : random(i))
    if (random(3) === 0) link(i, random(count))
    if (random(9) === 0) link(i, i)
  }
  return makeLinked(
    [
      {
        name: "public",
        tables: columns.map((list, i) => ({
          name: name(i),
          columns: [...list, "name", "created_at"],
        })),
      },
    ],
    keys,
  )
}
