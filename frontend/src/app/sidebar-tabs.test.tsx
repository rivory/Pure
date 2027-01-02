import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  connections,
  history,
  query,
  saved as savedApi,
  schema,
  type DeletedQuery,
  type PastRun,
  type SavedQuery,
} from "@/api"
import App from "@/App"
import { useUiStore } from "@/app/ui-store"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnectionStore } from "@/features/connections/store"
import { useSaveStore } from "@/features/sql/save-query"
import { useSessionStore } from "@/features/sql/session-store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeConnection, makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn(), setActive: vi.fn() },
  schema: { getSnapshot: vi.fn(), listDatabaseNames: vi.fn() },
  history: { search: vi.fn() },
  saved: {
    search: vi.fn(),
    save: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    restore: vi.fn(),
  },
  query: {
    run: vi.fn(),
    openSession: vi.fn(),
    closeAllSessions: vi.fn(),
    statements: vi.fn(),
  },
  tabs: { loadTabs: async () => [], saveTabs: async () => {} },
  appWindow: { titleBarDoubleClick: vi.fn() },
}))

const one = makeConnection({ database: "shop" })
const two = makeConnection({ uuid: "other", name: "Other", database: "blog" })
const here = connectionKey(one)

const report = (id: number, name: string): SavedQuery => ({
  id,
  connectionId: here,
  name,
  sql: `select ${id}`,
  savedAt: Date.now() - 8 * 86_400_000,
})
const run = (id: number, over: Partial<PastRun> = {}): PastRun => ({
  id,
  connectionId: here,
  database: "shop",
  sql: `select\n  ${id} from orders`,
  startedAt: Date.now(),
  durationMs: 1,
  rows: 11,
  error: "",
  ...over,
})

// What the two fakes hold.
let kept: SavedQuery[]
let runs: PastRun[]

beforeEach(() => {
  vi.resetAllMocks()
  toast.dismiss()
  kept = [report(1, "Cleanup"), report(2, "Late orders"), report(3, "Spend")]
  runs = [run(9), run(8, { sql: "select totl", error: "no such column" })]
  vi.mocked(connections.list).mockResolvedValue([one, two])
  vi.mocked(connections.setActive).mockResolvedValue(undefined)
  vi.mocked(schema.getSnapshot).mockResolvedValue(
    makeSnapshot([
      { name: "public", tables: [{ name: "orders", columns: ["id"] }] },
    ]),
  )
  vi.mocked(schema.listDatabaseNames).mockResolvedValue([])
  vi.mocked(query.closeAllSessions).mockResolvedValue(undefined)
  vi.mocked(query.statements).mockResolvedValue([])
  vi.mocked(savedApi.search).mockImplementation(async (uuid, needle) =>
    kept.filter((q) => q.connectionId === uuid && q.name.includes(needle)),
  )
  vi.mocked(history.search).mockImplementation(
    async (uuid, needle, before = 0) =>
      runs
        .filter((r) => r.connectionId === uuid && r.sql.includes(needle))
        .filter((r) => !before || r.id < before)
        .slice(0, 50),
  )
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useUiStore.setState(useUiStore.getInitialState(), true)
  useSaveStore.setState(useSaveStore.getInitialState(), true)
  useSessionStore.setState(useSessionStore.getInitialState(), true)
  useUiStore.setState({ view: "app" })
  useConnectionStore.getState().select(here)
})

const sideTab = (name: string) => screen.getByRole("tab", { name })
const list = (name: string) => screen.getByRole("list", { name })
const row = (name: RegExp) => screen.getByRole("button", { name })
const rows = (name: string) =>
  within(list(name))
    .getAllByRole("listitem")
    .map((li) => li.textContent)
const active = () => {
  const { tabs, activeTabId } = useTabsStore.getState()
  return tabs.find((t) => t.id === activeTabId)!
}

async function show(name: "Saved" | "History") {
  const user = userEvent.setup()
  renderWithProviders(<App />)
  await screen.findByRole("treeitem", { name: "orders" })
  await user.click(sideTab(name))
  await waitFor(() =>
    expect(rows(name === "Saved" ? "Saved queries" : "Past runs")).not.toEqual(
      [],
    ),
  )
  return user
}

describe("the switch", () => {
  it("moves with the arrows and keeps the tree and its filter", async () => {
    const user = await show("Saved")
    expect(screen.queryByRole("tree")).toBeNull()

    await user.keyboard("{ArrowLeft}")
    await waitFor(() => expect(sideTab("Schema")).toHaveFocus())
    expect(screen.getByRole("treeitem", { name: "orders" })).toBeVisible()
    // It was never taken away, so nothing was read again.
    expect(schema.getSnapshot).toHaveBeenCalledTimes(1)

    await user.keyboard("{ArrowRight}{ArrowRight}")
    await waitFor(() => expect(sideTab("History")).toHaveFocus())
    expect(list("Past runs")).toBeVisible()
  })

  it("keeps a search while another tab is shown", async () => {
    const user = await show("Saved")
    await user.type(
      screen.getByRole("textbox", { name: "Search saved queries" }),
      "Spe",
    )
    await user.click(sideTab("History"))
    await user.click(sideTab("Saved"))

    expect(
      screen.getByRole("textbox", { name: "Search saved queries" }),
    ).toHaveValue("Spe")
    await waitFor(() => expect(rows("Saved queries")).toHaveLength(1))
  })
})

describe("Saved", () => {
  it("lists those of the connection, and marks the one that is open", async () => {
    kept.push({ ...report(4, "Posts"), connectionId: connectionKey(two) })
    const user = await show("Saved")
    expect(rows("Saved queries")).toEqual([
      "CleanupSaved last week",
      "Late ordersSaved last week",
      "SpendSaved last week",
    ])

    await user.click(row(/^Late orders/))

    expect(active()).toMatchObject({ title: "Late orders", savedId: 2 })
    expect(row(/^Late orders/)).toHaveAttribute("aria-current", "true")
    await user.click(row(/^Late orders/))
    expect(useTabsStore.getState().tabs).toHaveLength(2)

    act(() => useConnectionStore.getState().select(connectionKey(two)))
    await waitFor(() =>
      expect(rows("Saved queries")).toEqual(["PostsSaved last week"]),
    )
  })

  it("says why it is empty", async () => {
    const user = await show("Saved")
    const search = screen.getByRole("textbox", { name: "Search saved queries" })
    await user.type(search, "zzz")
    expect(
      await screen.findByText("No saved query matches."),
    ).toBeInTheDocument()

    kept = []
    await user.clear(search)
    act(() => useSaveStore.setState({ changes: 1 }))
    expect(
      await screen.findByText(/^Nothing is saved yet\. .+ saves the query/),
    ).toBeInTheDocument()
  })

  it("is moved through with the arrows, and F2 renames", async () => {
    const user = await show("Saved")
    vi.mocked(savedApi.rename).mockImplementation(async (id, name) => {
      kept = kept.map((q) => (q.id === id ? { ...q, name } : q))
    })
    await user.click(screen.getByRole("textbox", { name: /Search saved/ }))
    await user.keyboard("{ArrowDown}")
    expect(row(/^Cleanup/)).toHaveFocus()
    await user.keyboard("{End}{ArrowUp}")
    expect(row(/^Late orders/)).toHaveFocus()

    await user.keyboard("{F2}{Escape}")
    await waitFor(() => expect(row(/^Late orders/)).toHaveFocus())
    expect(savedApi.rename).not.toHaveBeenCalled()

    await user.keyboard("{F2}Overdue{Enter}")
    await waitFor(() => expect(row(/^Overdue/)).toHaveFocus())
    expect(savedApi.rename).toHaveBeenCalledWith(2, "Overdue")
  })

  it("is deleted after a question in the row, and comes back with Undo", async () => {
    const user = await show("Saved")
    const gone = kept[1]
    vi.mocked(savedApi.remove).mockImplementation(async () => {
      kept = kept.filter((q) => q !== gone)
      return { query: gone } as DeletedQuery
    })
    vi.mocked(savedApi.restore).mockImplementation(async () => {
      kept = [kept[0], gone, kept[1]]
      return gone
    })
    const bin = () => row(/^Delete Late orders/)

    await user.click(bin())
    expect(screen.getByRole("alert")).toHaveTextContent(
      'Delete "Late orders"? Its history stays.',
    )
    expect(row(/^Keep it/)).toHaveFocus()
    await user.keyboard("{Enter}")
    await waitFor(() => expect(row(/^Late orders/)).toHaveFocus())
    expect(savedApi.remove).not.toHaveBeenCalled()

    await user.click(bin())
    await user.click(row(/^Delete$/))
    await waitFor(() => expect(rows("Saved queries")).toHaveLength(2))
    expect(row(/^Spend/)).toHaveFocus()

    await user.click(await screen.findByRole("button", { name: "Undo" }))
    await waitFor(() => expect(rows("Saved queries")).toHaveLength(3))
  })

  it("shows a query that was just saved", async () => {
    const user = await show("Saved")
    vi.mocked(savedApi.save).mockImplementation(async (q) => {
      const written = { ...q, id: 5, savedAt: Date.now() }
      kept = [written, ...kept]
      return written
    })
    act(() =>
      useTabsStore.getState().updateQueryTab("1", { queryText: "select 5" }),
    )

    await user.keyboard("{Meta>}s{/Meta}")
    await user.type(await screen.findByRole("textbox", { name: "Name" }), "All")
    await user.click(row(/^Save$/))

    await waitFor(() =>
      expect(rows("Saved queries")[0]).toBe("AllSaved just now"),
    )
  })
})

describe("History", () => {
  it("lists the runs, and opens one in a new tab without running it", async () => {
    const user = await show("History")
    expect(rows("Past runs")).toEqual([
      expect.stringMatching(/^select 9 from orders.*today.*, 11 rows$/),
      expect.stringMatching(/^select totl.*today.*, failed$/),
    ])

    await user.dblClick(row(/^select 9/))

    expect(useTabsStore.getState().tabs).toHaveLength(2)
    expect(active()).toMatchObject({
      queryText: "select\n  9 from orders",
      database: "shop",
      connectionId: here,
    })
    expect(query.run).not.toHaveBeenCalled()
  })

  it("is read again when a run ends", async () => {
    await show("History")
    const { patch } = useSessionStore.getState()
    act(() => patch("1", { runId: "r", phase: "running" }))
    runs = [run(10), ...runs]
    act(() => patch("1", { runId: null, phase: "done" }))

    await waitFor(() => expect(rows("Past runs")).toHaveLength(3))
  })

  it("is read to its end, a page at a time, and searched", async () => {
    runs = Array.from({ length: 120 }, (_, i) => run(120 - i))
    const user = await show("History")
    await waitFor(() => expect(rows("Past runs")).toHaveLength(120))
    expect(history.search).toHaveBeenCalledWith(here, "", 71)

    const search = screen.getByRole("textbox", { name: "Search history" })
    await user.type(search, "zzz")
    expect(await screen.findByText("No run matches.")).toBeInTheDocument()
  })

  it("says so when it cannot be read, and does not ask for ever", async () => {
    vi.mocked(history.search).mockRejectedValue(new Error("disk"))
    const user = userEvent.setup()
    renderWithProviders(<App />)
    await screen.findByRole("treeitem", { name: "orders" })
    await user.click(sideTab("History"))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not read the history.",
    )
    expect(history.search).toHaveBeenCalledTimes(1)
  })
})
