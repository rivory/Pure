import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "@/features/sql/tabs-store"

// The database of the tab on screen: what the tree shows. "" is the
// connection's own database.
export function useActiveDatabase(): string {
  const activeKey = useConnectionStore((s) => s.activeKey)

  return useTabsStore((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId)
    if (tab?.kind === "table" && tab.connectionId !== activeKey) return ""
    return tab?.database ?? ""
  })
}
