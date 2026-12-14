import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { connections, tabs as api, type SavedTab } from "@/api"
import { connectionKey } from "@/features/connections/connection-key"
import { toastError } from "@/shared/toast"
import { makeConnection } from "@/test/fixtures"
import { renderHookWithProviders, renderWithProviders } from "@/test/render"
import { useTabPersistence } from "./persist-tabs"
import { RestoredBanner } from "./restored-banner"
import { useSessionStore } from "./session-store"
import { useTabsStore } from "./tabs-store"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn() },
  tabs: { loadTabs: vi.fn(), saveTabs: vi.fn() },
}))
vi.mock("@/shared/toast", () => ({ toastError: vi.fn() }))

const connection = makeConnection({ uuid: "conn-1" as never })
const key = connectionKey(connection)

const saved = (over: Partial<SavedTab>): SavedTab => ({
  id: "1",
  title: "Query 1",
  database: "",
  connectionId: "",
  queryText: "",
  txOpen: false,
  active: false,
  savedId: 0,
  ...over,
})

async function start() {
  const hook = renderHookWithProviders(() => useTabPersistence())
  await waitFor(() => expect(hook.result.current).toBe(true))
  return hook
}

beforeEach(() => {
  vi.resetAllMocks()
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useSessionStore.setState({ runs: {} })
  vi.mocked(connections.list).mockResolvedValue([connection])
  vi.mocked(api.loadTabs).mockResolvedValue([])
  vi.mocked(api.saveTabs).mockResolvedValue()
})
afterEach(() => vi.useRealTimers())

describe("restoring the tabs", () => {
  it("puts them back with their text, database, connection and the active one", async () => {
    vi.mocked(api.loadTabs).mockResolvedValue([
      saved({ queryText: "select 1", connectionId: key }),
      saved({
        id: "3",
        title: "orders",
        database: "shop",
        active: true,
        txOpen: true,
      }),
    ])

    await start()

    const state = useTabsStore.getState()
    expect(state.tabs).toMatchObject([
      { id: "1", queryText: "select 1", connectionId: key },
      { id: "3", title: "orders", database: "shop" },
    ])
    expect(state.activeTabId).toBe("3")
    expect(state.restored).toEqual({ count: 2, txOpen: true })
    expect(api.saveTabs).not.toHaveBeenCalled()
  })

  it("keeps the SQL of a tab whose connection was deleted", async () => {
    vi.mocked(api.loadTabs).mockResolvedValue([
      saved({ queryText: "select 1", connectionId: "gone", database: "shop" }),
    ])

    await start()

    const tab = useTabsStore.getState().tabs[0]
    expect(tab).toMatchObject({
      queryText: "select 1",
      database: "",
      connectionGone: true,
    })
    expect(tab).not.toHaveProperty("connectionId")
  })

  it("says nothing about one empty tab", async () => {
    vi.mocked(api.loadTabs).mockResolvedValue([saved({})])

    await start()

    expect(useTabsStore.getState().restored).toBeNull()
  })

  it("does not write over tabs it could not read", async () => {
    vi.mocked(api.loadTabs).mockRejectedValue(new Error("locked"))
    const hook = await start()

    useTabsStore.getState().addTab()
    hook.unmount()

    expect(api.saveTabs).not.toHaveBeenCalled()
    expect(toastError).toHaveBeenCalled()
  })
})

describe("saving the tabs", () => {
  it("saves a little after a change, once for many", async () => {
    await start()
    vi.useFakeTimers()

    const { updateQueryTab } = useTabsStore.getState()
    updateQueryTab("1", { queryText: "sel" })
    updateQueryTab("1", { queryText: "select 2" })
    await vi.advanceTimersByTimeAsync(400)

    expect(api.saveTabs).toHaveBeenCalledTimes(1)
    expect(api.saveTabs).toHaveBeenCalledWith([
      saved({ queryText: "select 2", active: true }),
    ])
  })

  it("saves what is left when the window goes", async () => {
    await start()

    useTabsStore.getState().updateQueryTab("1", { queryText: "last words" })
    window.dispatchEvent(new Event("pagehide"))

    await waitFor(() => expect(api.saveTabs).toHaveBeenCalledTimes(1))
  })
})

describe("RestoredBanner", () => {
  beforeEach(() =>
    useTabsStore.setState({
      tabs: [
        {
          kind: "query",
          id: "2",
          title: "orders",
          queryText: "select 1",
          database: "",
        },
      ],
      activeTabId: "2",
      restored: { count: 1, txOpen: true },
    }),
  )

  it("keeps the tabs, and goes", async () => {
    renderWithProviders(<RestoredBanner />)
    expect(screen.getByRole("status")).toHaveTextContent(
      "An open transaction was rolled back.",
    )

    await userEvent.click(screen.getByRole("button", { name: "Keep them" }))

    expect(screen.queryByRole("status")).toBeNull()
    expect(useTabsStore.getState().tabs[0].title).toBe("orders")
  })

  it("starts fresh with one empty tab", async () => {
    renderWithProviders(<RestoredBanner />)

    await userEvent.click(screen.getByRole("button", { name: "Start fresh" }))

    expect(useTabsStore.getState().tabs).toEqual([
      {
        kind: "query",
        id: "3",
        title: "Query 1",
        queryText: "",
        database: "",
      },
    ])
  })
})
