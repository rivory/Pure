import type { Snapshot } from "@/api"
import { useSnapshotFor } from "@/features/schema/queries"
import { useSessionStore } from "@/features/sql/session-store"
import { useTabsStore } from "@/features/sql/tabs-store"

export interface TableName {
  schema: string
  table: string
}

// Views are left out: nothing can be imported into one.
const KINDS = ["table", "partitioned", "foreign"]

export interface ImportTable extends TableName {
  label: string
}

// The tables of a database, those of public without their schema.
export function importTables(snapshot: Snapshot | undefined): ImportTable[] {
  return (snapshot?.schemas ?? [])
    .filter((s) => !s.system)
    .flatMap((s) =>
      s.relations
        .filter((r) => KINDS.includes(r.kind))
        .map((r) => ({
          schema: s.name,
          table: r.name,
          label: `${s.name}.${r.name}`,
        })),
    )
}

// The table the tab on screen shows: its structure, or the rows of a query that
// reads one table. Null for anything else.
export function useShownTable(
  source: { connectionId: string; database: string } | null,
): TableName | null {
  const tab = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeTabId))
  const columns = useSessionStore((s) =>
    tab?.kind === "query"
      ? s.runs[tab.id]?.result?.statements.findLast((st) => st.set)?.set
          ?.columns
      : undefined,
  )
  const { data: snapshot } = useSnapshotFor(
    source?.connectionId ?? null,
    source?.database ?? "",
  )
  if (!tab || !snapshot) return null

  const oids = new Set(columns?.map((c) => c.tableOid))
  const [oid] = oids
  for (const schema of snapshot.schemas) {
    const found = schema.relations.find((r) =>
      tab.kind === "table"
        ? schema.name === tab.schema && r.name === tab.table
        : oids.size === 1 && oid !== 0 && r.oid === oid,
    )
    if (found) {
      return KINDS.includes(found.kind)
        ? { schema: schema.name, table: found.name }
        : null
    }
  }
  return null
}
