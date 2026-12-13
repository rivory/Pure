import { useEffect } from "react"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { schema } from "@/api"
import { useSessionStore } from "@/features/sql/session-store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { queryKeys } from "@/shared/lib/query-keys"
import { treeScope } from "./expand-store"

// The reads in progress, by connection and database, and whether another is
// wanted after it: a script run many times in a row costs one read at a time.
const reading = new Map<string, { again: boolean }>()

// Reads a database again after its structure changed. A failure is quiet: the
// tree keeps what it had, and Refresh is there.
export async function refreshSnapshot(
  client: QueryClient,
  connectionKey: string,
  database: string,
): Promise<void> {
  // A database may have been created or dropped.
  void client.invalidateQueries({
    queryKey: queryKeys.databaseNames(connectionKey),
  })

  const id = treeScope(connectionKey, database)
  const running = reading.get(id)
  if (running) {
    running.again = true
    return
  }
  const state = { again: false }
  reading.set(id, state)
  const queryKey = queryKeys.snapshot(connectionKey, database)
  try {
    do {
      state.again = false
      const snapshot = await schema.getSnapshot(connectionKey, database, true)
      // A first read still on its way would put older data back.
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, snapshot)
    } while (state.again)
  } catch {
    // See above.
  } finally {
    reading.delete(id)
  }
}

// Refreshes the schema of a tab's database when one of its runs committed a
// change of the structure, whether or not the tab is on screen.
export function useRefreshAfterDdl(): void {
  const client = useQueryClient()

  useEffect(
    () =>
      useSessionStore.subscribe(({ runs }, before) => {
        for (const [tabId, run] of Object.entries(runs)) {
          if (
            !run.result?.schemaChanged ||
            run.result === before.runs[tabId]?.result ||
            !run.connectionKey
          )
            continue
          const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId)
          if (tab?.kind !== "query") continue
          void refreshSnapshot(client, run.connectionKey, tab.database)
        }
      }),
    [client],
  )
}
