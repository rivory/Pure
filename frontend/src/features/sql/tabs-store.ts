import { create } from "zustand"
import { strings } from "@/shared/strings"
import type { QueryResults } from "./types"

// A tab of the content area. `kind` tells which view it shows. Only query tabs
// are opened today; the table kind is here so that a table view can be added
// later without reshaping the store.
export type Tab = { id: string; title: string } & (
  | { kind: "query"; queryText: string; results: QueryResults | null }
  | { kind: "table"; database: string; table: string }
)

export type QueryTab = Extract<Tab, { kind: "query" }>

interface TabsState {
  tabs: Tab[]
  activeTabId: string
  // The tab just opened, whose editor takes the focus when it mounts.
  focusTabId: string | null
  clearFocusRequest: () => void
  // Opens a new, empty query tab and makes it the active one.
  addTab: () => void
  // The last tab stays open. Closing the active one activates the last that remains.
  closeTab: (id: string) => void
  setActive: (id: string) => void
  updateQueryTab: (
    id: string,
    state: { queryText: string; results: QueryResults | null },
  ) => void
}

function newQueryTab(id: string): QueryTab {
  return {
    kind: "query",
    id,
    title: strings.sql.queryTabTitle(id),
    queryText: "",
    results: null,
  }
}

export const useTabsStore = create<TabsState>((set) => ({
  tabs: [newQueryTab("1")],
  activeTabId: "1",
  focusTabId: null,
  clearFocusRequest: () => set({ focusTabId: null }),

  addTab: () =>
    set(({ tabs }) => {
      // The next free query number: one more than the highest in use.
      const usedNumbers = tabs.map((tab) => {
        const match = tab.title.match(/Query (\d+)/)
        return match ? parseInt(match[1], 10) : 0
      })
      const id = String(Math.max(...usedNumbers, 0) + 1)

      return {
        tabs: [...tabs, newQueryTab(id)],
        activeTabId: id,
        focusTabId: id,
      }
    }),

  closeTab: (id) =>
    set(({ tabs, activeTabId }) => {
      if (tabs.length === 1) return {}

      const remaining = tabs.filter((tab) => tab.id !== id)
      if (id !== activeTabId) return { tabs: remaining }

      return {
        tabs: remaining,
        activeTabId: remaining[remaining.length - 1].id,
      }
    }),

  setActive: (id) => set({ activeTabId: id }),

  updateQueryTab: (id, { queryText, results }) =>
    set(({ tabs }) => {
      const current = tabs.find((tab) => tab.id === id)
      // Nothing to write: the editor reports its state again on every mount.
      if (
        current?.kind !== "query" ||
        (current.queryText === queryText && current.results === results)
      ) {
        return {}
      }

      return {
        tabs: tabs.map((tab) =>
          tab.id === id && tab.kind === "query"
            ? { ...tab, queryText, results }
            : tab,
        ),
      }
    }),
}))
