import { create } from "zustand"
import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "@/features/sql/tabs-store"

// What the relations layer is about: a database ("" is the connection's own),
// and the table to start on. Null while the layer is closed.
export interface RelationsTarget {
  connectionId: string
  database: string
  schema?: string
  table?: string
}

interface RelationsState {
  target: RelationsTarget | null
  open: (target: RelationsTarget) => void
  close: () => void
}

export const useRelationsStore = create<RelationsState>((set) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => set({ target: null }),
}))

// The database of the tab on screen, and the table when the tab shows one. Null
// without a connection.
export function activeTarget(): RelationsTarget | null {
  const { tabs, activeTabId } = useTabsStore.getState()
  const tab = tabs.find((t) => t.id === activeTabId)
  if (tab?.kind === "table") {
    const { connectionId, database, schema, table } = tab
    return { connectionId, database, schema, table }
  }

  const selected = useConnectionStore.getState().activeKey
  if (tab?.connectionId && !tab.connectionGone) {
    return { connectionId: tab.connectionId, database: tab.database }
  }
  // The database of a connection that is gone means nothing on another one.
  return selected
    ? {
        connectionId: selected,
        database: tab?.connectionGone ? "" : (tab?.database ?? ""),
      }
    : null
}
