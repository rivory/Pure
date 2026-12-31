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
