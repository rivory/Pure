import { useTabsStore } from "@/features/sql/tabs-store"

// The database of the tab on screen: what the tree shows. "" is the
// connection's own database.
export function useActiveDatabase(): string {
  return useTabsStore((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId)
    return tab?.kind === "query" ? tab.database : ""
  })
}
