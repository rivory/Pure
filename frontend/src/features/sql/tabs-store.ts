import { create } from "zustand"
import type { DeletedQuery } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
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
        // The saved query it came from; its title is that query's name.
        savedId?: number
        // It came from a saved query that was deleted: undoing that deletion
        // ties it to the query again.
        deletion?: DeletedQuery
      }
    | {
        kind: "table"
        connectionId: string
        database: string
        schema: string
        table: string
      }
  )

export type QueryTab = Extract<Tab, { kind: "query" }>

// The SQL of a query tab; "" for any other. It changes on every key typed: a
// component that only needs it in an action reads it with getState.
export function queryTextOf({ tabs }: { tabs: Tab[] }, id: string): string {
  const tab = tabs.find((t) => t.id === id)
  return tab?.kind === "query" ? tab.queryText : ""
}

interface TabsState {
  tabs: Tab[]
  activeTabId: string
  // The tab just opened, whose editor takes the focus when it mounts.
  focusTabId: string | null
  clearFocusRequest: () => void
  // Opens a new, empty query tab on the database of the active one, and makes it
  // the active one.
  addTab: () => void
  // Opens a query tab on a database, with some text, and makes it the active
  // one. It returns the id of the tab.
  openTab: (tab: {
    connectionId?: string
    database: string
    queryText?: string
    title?: string
    savedId?: number
  }) => string
  // Opens the structure of a table in a tab, or goes to the one that has it.
  openTable: (target: {
    connectionId: string
    database: string
    schema: string
    table: string
  }) => void
  // The tab holds this saved query, under its name.
  setSaved: (id: string, savedId: number, title: string) => void
  // A saved query has another name: so do its tabs, also the closed ones.
  renameSaved: (savedId: number, title: string) => void
  // A saved query was deleted: no tab saves over its id any more.
  forgetSaved: (savedId: number, deletion: DeletedQuery) => void
  // That deletion was undone. The query can have come back under another id.
  restoreSaved: (deletion: DeletedQuery, savedId: number, title: string) => void
  // Closing the active tab activates the last that remains. The last of all is
  // replaced by an empty one.
  closeTab: (id: string) => void
  // Tabs closed with text in them, the last closed last. They are not kept
  // after the application ends.
  closed: QueryTab[]
  reopenTab: () => void
  // The tab the user is asked about before it is closed.
  closingTabId: string | null
  askClose: (id: string | null) => void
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
  {
    database = "",
    queryText = "",
    title = "",
    connectionId = "",
    savedId = 0,
  } = {},
): QueryTab {
  return {
    ...(savedId ? { savedId } : {}),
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

// The database a new tab takes over from the one on screen. Not when that one is
// on another connection than the sidebar: the database may not exist there.
function sameDatabase(tab: Tab | undefined) {
  if (!tab?.database) return {}
  const { activeKey } = useConnectionStore.getState()
  return tab.connectionId && tab.connectionId === activeKey
    ? { database: tab.database, connectionId: tab.connectionId }
    : {}
}

// How many closed tabs can be reopened.
const MAX_CLOSED = 10

// The closed tabs with these added, those worth reopening.
const remember = (closed: QueryTab[], tabs: Tab[]) =>
  [
    ...closed,
    ...tabs.filter(
      (t): t is QueryTab => t.kind === "query" && t.queryText.trim() !== "",
    ),
  ].slice(-MAX_CLOSED)

// The next "Query N". It can differ from the id.
function nextTitle(tabs: Tab[]): string {
  const used = tabs.map((t) => Number(/^Query (\d+)$/.exec(t.title)?.[1] ?? 0))
  return strings.sql.queryTabTitle(String(Math.max(...used, 0) + 1))
}

// Changes the query tabs that match, open or closed.
function changeQueryTabs(
  { tabs, closed }: TabsState,
  matches: (tab: QueryTab) => boolean,
  change: Partial<QueryTab>,
) {
  const apply = <T extends Tab>(tab: T): T =>
    tab.kind === "query" && matches(tab) ? { ...tab, ...change } : tab

  return { tabs: tabs.map(apply), closed: closed.map(apply) }
}

export const useTabsStore = create<TabsState>((set) => ({
  tabs: [newQueryTab("1")],
  activeTabId: "1",
  focusTabId: null,
  clearFocusRequest: () => set({ focusTabId: null }),

  addTab: () =>
    set(({ tabs, activeTabId }) => {
      const id = nextId(tabs)
      const active = tabs.find((t) => t.id === activeTabId)

      return {
        tabs: [
          ...tabs,
          newQueryTab(id, { title: nextTitle(tabs), ...sameDatabase(active) }),
        ],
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

  openTable: (target) =>
    set(({ tabs }) => {
      const open = tabs.find(
        (t) =>
          t.kind === "table" &&
          t.connectionId === target.connectionId &&
          t.database === target.database &&
          t.schema === target.schema &&
          t.table === target.table,
      )
      if (open) return { activeTabId: open.id }
      const id = nextId(tabs)
      const tab: Tab = { kind: "table", id, title: target.table, ...target }

      return { tabs: [...tabs, tab], activeTabId: id }
    }),

  closed: [],
  closingTabId: null,
  askClose: (closingTabId) => set({ closingTabId }),

  closeTab: (id) =>
    set((state) => {
      const { tabs, activeTabId } = state
      const left = tabs.filter((tab) => tab.id !== id)
      // A new id, so that nothing of the closed tab is shown in it.
      const remaining =
        left.length > 0
          ? left
          : [
              newQueryTab(nextId(tabs), {
                title: nextTitle([]),
                ...sameDatabase(tabs[0]),
              }),
            ]
      const next = remaining[remaining.length - 1]

      return {
        tabs: remaining,
        closingTabId: null,
        closed: remember(
          state.closed,
          tabs.filter((tab) => tab.id === id),
        ),
        ...(id === activeTabId
          ? {
              activeTabId: next.id,
              focusTabId: next.kind === "query" ? next.id : null,
            }
          : {}),
        ...(left.length === 0 ? { restored: null } : {}),
      }
    }),

  reopenTab: () =>
    set(({ tabs, closed }) => {
      const last = closed.at(-1)
      if (!last) return {}
      // A new id: the old one may be in use again.
      const id = nextId(tabs)

      return {
        tabs: [...tabs, { ...last, id }],
        activeTabId: id,
        focusTabId: id,
        closed: closed.slice(0, -1),
      }
    }),

  setActive: (id) => set({ activeTabId: id }),

  setSaved: (id, savedId, title) =>
    set(({ tabs }) => ({
      tabs: tabs.map((tab) =>
        tab.id === id && tab.kind === "query"
          ? { ...tab, savedId, title, deletion: undefined }
          : tab,
      ),
    })),

  renameSaved: (savedId, title) =>
    set((state) =>
      changeQueryTabs(state, (tab) => tab.savedId === savedId, { title }),
    ),

  forgetSaved: (savedId, deletion) =>
    set((state) =>
      changeQueryTabs(state, (tab) => tab.savedId === savedId, {
        savedId: undefined,
        deletion,
      }),
    ),

  // By the deletion and not by the old id, which SQLite can have given to
  // another query since.
  restoreSaved: (deletion, savedId, title) =>
    set((state) =>
      changeQueryTabs(state, (tab) => tab.deletion === deletion, {
        savedId,
        title,
        deletion: undefined,
      }),
    ),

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
    set(({ tabs, closed }) => {
      // A new id, so that no editor keeps the text of the tab it replaces.
      const id = nextId(tabs)

      return {
        tabs: [newQueryTab(id, { title: strings.sql.queryTabTitle("1") })],
        activeTabId: id,
        focusTabId: id,
        restored: null,
        // They can be reopened, one by one.
        closed: remember(closed, tabs),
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
