import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { DeletedQuery } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "./tabs-store"

const { getState, setState } = useTabsStore

beforeEach(() => {
  setState(useTabsStore.getInitialState(), true)
})

function ids() {
  return getState().tabs.map((t) => t.id)
}

describe("tabs store", () => {
  it("starts with one empty query tab, Query 1", () => {
    expect(getState().tabs).toEqual([
      {
        kind: "query",
        id: "1",
        title: "Query 1",
        queryText: "",
        database: "",
      },
    ])
    expect(getState().activeTabId).toBe("1")
  })

  describe("addTab", () => {
    it("adds the next query tab and makes it active", () => {
      getState().addTab()
      getState().addTab()

      expect(getState().tabs.map((t) => t.title)).toEqual([
        "Query 1",
        "Query 2",
        "Query 3",
      ])
      expect(ids()).toEqual(["1", "2", "3"])
      expect(getState().activeTabId).toBe("3")
    })

    it("numbers after the highest number in use, not the count", () => {
      getState().addTab()
      getState().addTab()
      getState().closeTab("2")

      getState().addTab()

      expect(ids()).toEqual(["1", "3", "4"])
      expect(getState().tabs[2].title).toBe("Query 4")
    })

    it("reuses a number once the highest tab is closed", () => {
      getState().addTab()
      getState().closeTab("2")

      getState().addTab()

      expect(ids()).toEqual(["1", "2"])
    })
  })

  describe("closeTab", () => {
    beforeEach(() => {
      getState().addTab()
      getState().addTab()
    })

    it("activates the last remaining tab when the active one is closed", () => {
      getState().setActive("2")

      getState().closeTab("2")

      expect(ids()).toEqual(["1", "3"])
      expect(getState().activeTabId).toBe("3")
    })

    it("keeps the active tab when another one is closed", () => {
      getState().setActive("1")

      getState().closeTab("2")

      expect(ids()).toEqual(["1", "3"])
      expect(getState().activeTabId).toBe("1")
    })

    it("replaces the last tab by an empty one, which can be undone", () => {
      getState().closeTab("2")
      getState().closeTab("3")
      getState().updateQueryTab("1", { queryText: "select 1" })

      getState().closeTab("1")

      expect(getState().tabs).toMatchObject([
        { id: "2", kind: "query", title: "Query 1", queryText: "" },
      ])
      expect(getState().activeTabId).toBe("2")
      expect(getState().focusTabId).toBe("2")

      getState().addTab()
      expect(getState().tabs[1].title).toBe("Query 2")
      getState().reopenTab()
      expect(getState().tabs[2]).toMatchObject({ queryText: "select 1" })
    })
  })

  describe("the database of a new tab", () => {
    const shop = { connectionId: "a", database: "shop" }
    const active = () =>
      getState().tabs.find((t) => t.id === getState().activeTabId)
    beforeEach(() => useConnectionStore.setState({ activeKey: "a" }))
    afterEach(() => useConnectionStore.setState({ activeKey: null }))

    it("is the one of the query tab on screen", () => {
      getState().openTab(shop)
      getState().addTab()
      expect(active()).toMatchObject({ ...shop, queryText: "" })
      getState().addTab()
      expect(active()).toMatchObject(shop)
    })

    it("is the one of the table on screen", () => {
      getState().openTable({ ...shop, schema: "public", table: "orders" })
      getState().addTab()
      expect(active()).toMatchObject({ kind: "query", ...shop })
    })

    it("is kept when the last tab is closed", () => {
      const id = getState().openTab(shop)
      getState().closeTab("1")
      getState().closeTab(id)
      expect(getState().tabs).toHaveLength(1)
      expect(active()).toMatchObject({ ...shop, queryText: "" })
    })

    it("is the connection's own when the tab is on another connection", () => {
      getState().openTab(shop)
      useConnectionStore.setState({ activeKey: "b" })
      getState().addTab()
      expect(active()).toMatchObject({ database: "" })
      expect(active()).not.toHaveProperty("connectionId")
    })
  })

  describe("setActive", () => {
    it("changes the active tab", () => {
      getState().addTab()

      getState().setActive("1")

      expect(getState().activeTabId).toBe("1")
    })
  })

  describe("openTab", () => {
    it("opens a tab on a database with some text, activates it and returns its id", () => {
      const id = getState().openTab({
        database: "analytics",
        queryText: "select 1",
        title: "orders",
      })

      expect(id).toBe("2")
      expect(getState().tabs[1]).toEqual({
        kind: "query",
        id: "2",
        title: "orders",
        queryText: "select 1",
        database: "analytics",
      })
      expect(getState().activeTabId).toBe("2")
      expect(getState().focusTabId).toBe("2")
    })

    it("numbers the next query tab, whatever the others are called", () => {
      getState().openTab({ database: "", title: "orders" })

      getState().addTab()

      expect(getState().tabs.map((t) => t.id)).toEqual(["1", "2", "3"])
      expect(getState().tabs[2].title).toBe("Query 2")
    })
  })

  describe("reopenTab", () => {
    it("brings back the last closed tab, with its text, under a new id", () => {
      getState().openTab({ database: "shop", queryText: "select 2" })
      getState().closeTab("2")

      getState().reopenTab()

      expect(getState().tabs.at(-1)).toMatchObject({
        id: "2",
        database: "shop",
        queryText: "select 2",
      })
      expect(getState().activeTabId).toBe("2")
      expect(getState().closed).toEqual([])
    })

    it("does not remember an empty tab, and does nothing with none", () => {
      getState().addTab()
      getState().closeTab("2")

      getState().reopenTab()

      expect(getState().tabs).toHaveLength(1)
    })

    it("remembers what Start fresh closes", () => {
      getState().updateQueryTab("1", { queryText: "select 1" })

      getState().startFresh()
      getState().reopenTab()

      expect(
        getState().tabs.map((t) => t.kind === "query" && t.queryText),
      ).toEqual(["", "select 1"])
    })
  })

  describe("updateQueryTab", () => {
    it("stores the text of one tab", () => {
      getState().addTab()

      getState().updateQueryTab("2", { queryText: "select 1" })

      expect(getState().tabs[0]).toMatchObject({ queryText: "" })
      expect(getState().tabs[1]).toMatchObject({ queryText: "select 1" })
    })

    it("leaves the state alone when nothing changed", () => {
      getState().updateQueryTab("1", { queryText: "select 1" })
      const before = getState().tabs

      getState().updateQueryTab("1", { queryText: "select 1" })

      expect(getState().tabs).toBe(before)
    })

    it("ignores a tab that does not exist and a tab that is not a query", () => {
      setState({
        tabs: [
          {
            kind: "table",
            id: "t",
            title: "users",
            connectionId: "c",
            database: "d",
            schema: "public",
            table: "u",
          },
        ],
        activeTabId: "t",
      })
      const before = getState().tabs

      getState().updateQueryTab("t", { queryText: "x" })
      getState().updateQueryTab("missing", { queryText: "x" })

      expect(getState().tabs).toBe(before)
    })
  })
})

describe("the structure tab of a table", () => {
  it("is opened once", () => {
    useTabsStore.setState(useTabsStore.getInitialState(), true)
    const target = {
      connectionId: "c",
      database: "",
      schema: "public",
      table: "orders",
    }

    useTabsStore.getState().openTable(target)
    useTabsStore.getState().setActive("1")
    useTabsStore.getState().openTable(target)

    const { tabs, activeTabId } = useTabsStore.getState()
    expect(tabs).toHaveLength(2)
    expect(tabs.find((t) => t.id === activeTabId)).toMatchObject(target)
  })
})

describe("the tabs of a saved query", () => {
  const deletion = (name: string) =>
    ({ query: { id: 7, name } }) as unknown as DeletedQuery
  const links = () =>
    [...getState().tabs, ...getState().closed].map((t) =>
      t.kind === "query" ? [t.title, t.savedId] : [],
    )
  const open = (title: string) =>
    getState().openTab({ database: "", queryText: "x", title, savedId: 7 })

  it("take its new name, also when they are closed", () => {
    const id = open("Late")
    getState().closeTab(id)
    open("Late")

    getState().renameSaved(7, "Overdue")

    expect(links()).toEqual([
      ["Query 1", undefined],
      ["Overdue", 7],
      ["Overdue", 7],
    ])
  })

  it("come back to it with that deletion, and not with another of the same id", () => {
    const first = deletion("Late")
    const second = deletion("New")
    open("Late")
    getState().forgetSaved(7, first)
    open("New")
    getState().forgetSaved(7, second)

    getState().restoreSaved(second, 7, "New")
    expect(links()).toEqual([
      ["Query 1", undefined],
      ["Late", undefined],
      ["New", 7],
    ])
    getState().restoreSaved(first, 8, "Late")
    expect(links()[1]).toEqual(["Late", 8])
  })

  it("stay with what they were saved as since", () => {
    const gone = deletion("Late")
    const id = open("Late")
    getState().forgetSaved(7, gone)
    getState().setSaved(id, 9, "Mine")

    getState().restoreSaved(gone, 7, "Late")

    expect(links()[1]).toEqual(["Mine", 9])
  })
})
