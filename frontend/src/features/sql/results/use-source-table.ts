import type { ResultSet } from "@/api"
import { useSnapshotFor } from "@/features/schema/queries"
import { useSessionStore } from "../session-store"
import { useTabsStore } from "../tabs-store"
import { sourceTable } from "./source-table"

// The table a result of a tab was read from (see sourceTable).
export function useSourceTable(tabId: string, set: ResultSet): string {
  const connectionKey = useSessionStore(
    (s) => s.runs[tabId]?.connectionKey ?? null,
  )
  const database = useTabsStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    return tab?.kind === "query" ? tab.database : ""
  })
  const { data: snapshot } = useSnapshotFor(connectionKey, database)
  return sourceTable(snapshot, set.columns)
}
