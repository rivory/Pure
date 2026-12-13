import { create } from "zustand"
import { strings } from "@/shared/strings"

// A tab of the content area. `kind` tells which view it shows. Only query tabs
// are opened today; the table kind is here so that a table view can be added
// later without reshaping the store.
export type Tab = { id: string; title: string } &
  // `database` is the one the tab runs on; "" is the connection's own.
  (
    | {
        kind: "query"
        queryText: string
        database: string
        // The connection the tab belongs to, once it has one.
        connectionId?: string
        // It was deleted while the application was closed.
        connectionGone?: boolean
      }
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
  // Opens a query tab on a database, with some text, and makes it the active
  // one. It returns the id of the tab.
  openTab: (tab: {
    connectionId?: string
    database: string
    queryText?: string
    title?: string
  }) => string
  // The last tab stays open. Closing the active one activates the last that remains.
  closeTab: (id: string) => void
  setActive: (id: string) => void
  updateQueryTab: (id: string, state: { queryText: string }) => void
  // The tab ran on this connection.
  setConnection: (id: string, connectionId: string) => void
  // Set when the tabs on screen are those of the last session.
  restored: { count: number; txOpen: boolean } | null
  dismissRestored: () => void
  // Replaces all the tabs by one empty one.
  startFresh: () => void
}

function newQueryTab(
  id: string,
  { database = "", queryText = "", title = "", connectionId = "" } = {},
): QueryTab {
  return {
    ...(connectionId ? { connectionId } : {}),
    kind: "query",
    id,
    title: title || strings.sql.queryTabTitle(id),
    queryText,
    database,
  }
}

// The next free tab id: one more than the highest number in use.
function nextId(tabs: Tab[]): string {
  const used = tabs.map((tab) => {
    const match = tab.title.match(/Query (\d+)/)
    return match ? parseInt(match[1], 10) : 0
  })
  const ids = tabs.map((tab) => parseInt(tab.id, 10) || 0)
  return String(Math.max(...used, ...ids, 0) + 1)
}

export const useTabsStore = create<TabsState>((set) => ({
  tabs: [newQueryTab("1")],
  activeTabId: "1",
  focusTabId: null,
  clearFocusRequest: () => set({ focusTabId: null }),

  addTab: () =>
    set(({ tabs }) => {
      const id = nextId(tabs)

      return {
        tabs: [...tabs, newQueryTab(id)],
        activeTabId: id,
        focusTabId: id,
      }
    }),

  openTab: (tab) => {
    let id = ""
    set(({ tabs }) => {
      id = nextId(tabs)

      return {
        tabs: [...tabs, newQueryTab(id, tab)],
        activeTabId: id,
        focusTabId: id,
      }
    })

    return id
  },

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

  setConnection: (id, connectionId) =>
    set(({ tabs }) => ({
      tabs: tabs.map((tab) =>
        tab.id === id && tab.kind === "query"
          ? { ...tab, connectionId, connectionGone: false }
          : tab,
      ),
    })),

  restored: null,
  dismissRestored: () => set({ restored: null }),
  startFresh: () =>
    set(({ tabs }) => {
      // A new id, so that no editor keeps the text of the tab it replaces.
      const id = nextId(tabs)

      return {
        tabs: [newQueryTab(id, { title: strings.sql.queryTabTitle("1") })],
        activeTabId: id,
        focusTabId: id,
        restored: null,
      }
    }),

  updateQueryTab: (id, { queryText }) =>
    set(({ tabs }) => {
      const current = tabs.find((tab) => tab.id === id)
      // Nothing to write: the editor reports its state again on every mount.
      if (current?.kind !== "query" || current.queryText === queryText) {
        return {}
      }

      return {
        tabs: tabs.map((tab) =>
          tab.id === id && tab.kind === "query" ? { ...tab, queryText } : tab,
        ),
      }
    }),
}))
