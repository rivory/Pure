import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppError, schema } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { runTab } from "@/features/sql/run-controller"
import { useSessionStore } from "@/features/sql/session-store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeSnapshot } from "@/test/fixtures"
import { renderHookWithProviders, renderWithProviders } from "@/test/render"
import { useExpandStore } from "./expand-store"
import { useRefreshSnapshot, useSnapshot } from "./queries"
import { SchemaPanel } from "./schema-panel"
import { SidebarProvider } from "@/shared/ui/sidebar"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  schema: { getSnapshot: vi.fn(), listDatabaseNames: vi.fn() },
}))
vi.mock("@/features/sql/run-controller", () => ({ runTab: vi.fn() }))

const shop = makeSnapshot([
  {
    name: "public",
    tables: [
      { name: "orders", columns: ["id", "customer_email"] },
      { name: "big_orders", kind: "view" },
    ],
  },
  { name: "pg_catalog", system: true, tables: [{ name: "pg_class" }] },
])

// Selects a connection and has the backend confirm it, as App does.
function activate(key: string) {
  act(() => {
    useConnectionStore.getState().select(key)
    useConnectionStore.getState().markActivated(key)
  })
}

const renderPanel = () =>
  renderWithProviders(<SchemaPanel />, { wrapper: SidebarProvider })

beforeEach(() => {
  vi.resetAllMocks()
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useSessionStore.setState({ runs: {} })
  useExpandStore.setState(useExpandStore.getInitialState(), true)
  vi.mocked(schema.getSnapshot).mockResolvedValue(shop)
  vi.mocked(schema.listDatabaseNames).mockResolvedValue([
    "postgres",
    "analytics",
  ])
})

describe("useSnapshot", () => {
  it("does not call the backend before a connection is activated", async () => {
    act(() => useConnectionStore.getState().select("a"))
    renderHookWithProviders(() => useSnapshot(""))

    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(schema.getSnapshot).not.toHaveBeenCalled()
  })

  it("reads the snapshot of the selected connection once", async () => {
    activate("a")
    const { result, rerender } = renderHookWithProviders(() =>
      useSnapshot("analytics"),
    )

    await waitFor(() => expect(result.current.data).toBe(shop))
    rerender()

    expect(schema.getSnapshot).toHaveBeenCalledTimes(1)
    expect(schema.getSnapshot).toHaveBeenCalledWith("a", "analytics")
  })
})

describe("useRefreshSnapshot", () => {
  it("reads again past the backend's copy and replaces what is cached", async () => {
    activate("a")
    const fresh = makeSnapshot([
      { name: "public", tables: [{ name: "new_table" }] },
    ])
    const { result } = renderHookWithProviders(() => ({
      snapshot: useSnapshot(""),
      refresh: useRefreshSnapshot(),
    }))
    await waitFor(() => expect(result.current.snapshot.data).toBe(shop))
    vi.mocked(schema.getSnapshot).mockResolvedValue(fresh)

    await act(() =>
      result.current.refresh.mutateAsync({ connectionKey: "a", database: "" }),
    )

    expect(schema.getSnapshot).toHaveBeenLastCalledWith("a", "", true)
    await waitFor(() => expect(result.current.snapshot.data).toEqual(fresh))
  })
})

describe("SchemaPanel", () => {
  const item = (name: string) => screen.findByRole("treeitem", { name })

  it("asks for a connection while there is none", () => {
    renderPanel()

    expect(screen.getByText(/You need to add/)).toBeInTheDocument()
    expect(schema.getSnapshot).not.toHaveBeenCalled()
  })

  it("lists the tables of public, without a schema row or their columns", async () => {
    activate("a")
    const user = userEvent.setup()
    renderPanel()

    await user.click(await item("orders"))

    expect(screen.queryByRole("treeitem", { name: "public" })).toBeNull()
    expect(await item("orders")).not.toHaveAttribute("aria-expanded")
    expect(screen.queryByText(/customer_email/)).toBeNull()
    expect(screen.getByText("view")).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Schema" })).toHaveTextContent(
      "public",
    )
  })

  it("filters tables and columns, and says when nothing matches", async () => {
    activate("a")
    const user = userEvent.setup()
    renderPanel()
    await item("orders")

    await user.type(
      screen.getByLabelText("Filter tables, columns and objects"),
      "email",
    )
    expect(screen.getByText("column customer_email")).toBeInTheDocument()
    expect(screen.queryByRole("treeitem", { name: "big_orders" })).toBeNull()

    await user.clear(
      screen.getByLabelText("Filter tables, columns and objects"),
    )
    await user.type(
      screen.getByLabelText("Filter tables, columns and objects"),
      "zzz",
    )
    expect(screen.getByText("Nothing is called “zzz”.")).toBeInTheDocument()
  })

  it("lists functions, sequences and enum types, which do nothing on a double-click", async () => {
    activate("a")
    vi.mocked(schema.getSnapshot).mockResolvedValue(
      makeSnapshot([
        {
          name: "public",
          tables: [{ name: "orders" }],
          objects: [
            { name: "order_total", kind: "function", args: ["integer"] },
            { name: "order_status", kind: "enum" },
          ],
        },
      ]),
    )
    const user = userEvent.setup()
    renderPanel()

    const fn = await item("order_total(integer)")
    expect(screen.getByText("enum type")).toBeInTheDocument()
    await user.dblClick(fn)
    expect(runTab).not.toHaveBeenCalled()
    expect(fn).not.toHaveAttribute("aria-expanded")

    await user.click(await item("orders"))
    await user.keyboard("{End}")
    expect(await item("order_status")).toHaveFocus()
  })

  it("offers the system schemas in the select once they are shown", async () => {
    activate("a")
    const user = userEvent.setup()
    renderPanel()
    await item("orders")

    await user.click(screen.getByRole("button", { name: "Tree options" }))
    await user.click(
      screen.getByRole("menuitemcheckbox", { name: "Show system schemas" }),
    )
    await user.click(screen.getByRole("combobox", { name: "Schema" }))
    await user.click(await screen.findByRole("option", { name: /pg_catalog/ }))

    expect(await item("pg_class")).toBeInTheDocument()
    expect(screen.queryByRole("treeitem", { name: "orders" })).toBeNull()
  })

  it("switches to the schema where the filter has matches", async () => {
    activate("a")
    vi.mocked(schema.getSnapshot).mockResolvedValue(
      makeSnapshot([
        { name: "public", tables: [{ name: "users" }] },
        { name: "shop", tables: [{ name: "orders" }] },
      ]),
    )
    const user = userEvent.setup()
    renderPanel()
    await item("users")

    await user.type(
      screen.getByLabelText("Filter tables, columns and objects"),
      "order",
    )
    await user.click(screen.getByRole("button", { name: "1 match in shop" }))

    expect(await item("orders")).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Schema" })).toHaveTextContent(
      "shop",
    )
  })

  it("refreshes from the menu", async () => {
    activate("a")
    const user = userEvent.setup()
    renderPanel()
    await item("orders")

    await user.click(screen.getByRole("button", { name: "Tree options" }))
    await user.click(screen.getByRole("menuitem", { name: "Refresh" }))

    await waitFor(() =>
      expect(schema.getSnapshot).toHaveBeenLastCalledWith("a", "", true),
    )
  })

  it("keeps a refresh for the connection it was asked of, when another is selected meanwhile", async () => {
    activate("a")
    const user = userEvent.setup()
    renderPanel()
    await item("orders")
    let answer: (s: typeof shop) => void = () => undefined
    vi.mocked(schema.getSnapshot).mockImplementation((key, _database, fresh) =>
      fresh
        ? new Promise((resolve) => (answer = resolve))
        : Promise.resolve(
            makeSnapshot([{ name: "public", tables: [{ name: `of_${key}` }] }]),
          ),
    )

    await user.click(screen.getByRole("button", { name: "Tree options" }))
    await user.click(screen.getByRole("menuitem", { name: "Refresh" }))
    activate("b")
    await item("of_b")
    await act(async () =>
      answer(makeSnapshot([{ name: "public", tables: [{ name: "new_a" }] }])),
    )

    expect(await item("of_b")).toBeInTheDocument()
    expect(screen.queryByRole("treeitem", { name: "new_a" })).toBeNull()
    activate("a")
    expect(await item("new_a")).toBeInTheDocument()
  })

  it("opens a tab with the first rows of a table, and runs it, on a double click", async () => {
    activate("a")
    const user = userEvent.setup()
    renderPanel()

    await user.dblClick(await item("orders"))

    const tabs = useTabsStore.getState().tabs
    const sql = 'select * from "public"."orders" limit 100;'
    expect(tabs).toHaveLength(2)
    expect(tabs[1]).toMatchObject({
      title: "orders",
      database: "",
      queryText: sql,
    })
    expect(useTabsStore.getState().activeTabId).toBe(tabs[1].id)
    expect(runTab).toHaveBeenCalledWith(tabs[1].id, "a", sql, false, "")
  })

  it("has a menu on a table: select its rows, or copy its name", async () => {
    const user = userEvent.setup()
    activate("a")
    renderPanel()

    await user.pointer({
      keys: "[MouseRight]",
      target: await item("orders"),
    })
    await user.click(screen.getByRole("menuitem", { name: "Copy name" }))
    expect(await navigator.clipboard.readText()).toBe("orders")

    await user.pointer({ keys: "[MouseRight]", target: await item("orders") })
    await user.click(screen.getByRole("menuitem", { name: "Select rows" }))
    expect(runTab).toHaveBeenCalledTimes(1)
  })

  it("moves with the keyboard: Enter for the rows, Alt+Enter for the structure", async () => {
    activate("a")
    const user = userEvent.setup()
    renderPanel()
    const orders = await item("orders")
    orders.focus()

    await user.keyboard("{ArrowRight}")
    expect(orders).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(await item("big_orders")).toHaveFocus()
    await user.keyboard("{ArrowUp}{Enter}")
    expect(runTab).toHaveBeenCalledTimes(1)
    expect(useTabsStore.getState().tabs.at(-1)).toMatchObject({
      kind: "query",
      title: "orders",
    })

    await user.keyboard("{Alt>}{Enter}{/Alt}")
    expect(runTab).toHaveBeenCalledTimes(1)
    expect(useTabsStore.getState().tabs.at(-1)).toMatchObject({
      kind: "table",
      table: "orders",
    })
  })

  it("opens a partitioned table to its partitions with the keyboard", async () => {
    activate("a")
    const parts = makeSnapshot([
      {
        name: "public",
        tables: [{ name: "events" }, { name: "events_2026" }],
      },
    ])
    Object.assign(parts.schemas[0].relations[1], {
      parentSchema: "public",
      parent: "events",
    })
    vi.mocked(schema.getSnapshot).mockResolvedValue(parts)
    const user = userEvent.setup()
    renderPanel()
    const events = await item("events")
    events.focus()

    await user.keyboard("{ArrowRight}")
    expect(events).toHaveAttribute("aria-expanded", "true")
    await user.keyboard("{ArrowRight}")
    expect(await item("events_2026")).toHaveFocus()
    await user.keyboard("{ArrowLeft}{ArrowLeft}")
    expect(events).toHaveFocus()
    expect(events).toHaveAttribute("aria-expanded", "false")
    await user.keyboard(" ")
    expect(events).toHaveAttribute("aria-expanded", "true")
  })

  it("opens the structure of a table the role cannot read", async () => {
    activate("a")
    const locked = makeSnapshot([
      { name: "public", tables: [{ name: "secret" }] },
    ])
    Object.assign(locked.schemas[0].relations[0], { canSelect: false })
    vi.mocked(schema.getSnapshot).mockResolvedValue(locked)
    const user = userEvent.setup()
    renderPanel()

    await user.dblClick(await item("secret"))

    expect(runTab).not.toHaveBeenCalled()
    expect(useTabsStore.getState().tabs.at(-1)).toMatchObject({
      kind: "table",
      table: "secret",
    })
  })

  it("shows the error with its code, and reads again on Retry", async () => {
    activate("a")
    vi.mocked(schema.getSnapshot).mockRejectedValueOnce(
      new AppError("PERMISSION_DENIED", "permission denied for schema x"),
    )
    const user = userEvent.setup()
    renderPanel()

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("permission denied for schema x")
    expect(alert).toHaveTextContent("PERMISSION_DENIED")
    await user.click(screen.getByRole("button", { name: "Retry" }))

    expect(await item("orders")).toBeInTheDocument()
  })

  it("says so when the database has no tables", async () => {
    activate("a")
    vi.mocked(schema.getSnapshot).mockResolvedValue(
      makeSnapshot([{ name: "public" }]),
    )
    renderPanel()

    expect(
      await screen.findByText("No tables yet in public."),
    ).toBeInTheDocument()
  })

  it("follows the tab on screen: its database is the one read", async () => {
    activate("a")
    useTabsStore.getState().openTab({ database: "analytics" })
    renderPanel()

    await waitFor(() =>
      expect(schema.getSnapshot).toHaveBeenCalledWith("a", "analytics"),
    )
  })
})

describe("the database select", () => {
  async function pick(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(await screen.findByRole("combobox", { name: "Database" }))
    await user.click(await screen.findByRole("option", { name }))
  }

  it("opens a tab on the database picked", async () => {
    activate("a")
    // The tab that exists is on the own database and has text: not reusable.
    useTabsStore.setState({
      tabs: [
        {
          kind: "query",
          id: "1",
          title: "Query 1",
          queryText: "select 1",
          database: "",
        },
      ],
      activeTabId: "1",
    })
    const user = userEvent.setup()
    renderPanel()

    await pick(user, "analytics")

    const { tabs, activeTabId } = useTabsStore.getState()
    expect(tabs).toHaveLength(2)
    expect(tabs[1]).toMatchObject({ database: "analytics", queryText: "" })
    expect(activeTabId).toBe(tabs[1].id)
  })

  it("focuses an empty tab already on that database instead of opening another", async () => {
    activate("a")
    useTabsStore.setState({
      tabs: [
        {
          kind: "query",
          id: "1",
          title: "Query 1",
          queryText: "select 1",
          database: "",
        },
        {
          kind: "query",
          id: "2",
          title: "Query 2",
          queryText: "",
          database: "analytics",
        },
      ],
      activeTabId: "1",
    })
    const user = userEvent.setup()
    renderPanel()

    await pick(user, "analytics")

    expect(useTabsStore.getState().tabs).toHaveLength(2)
    expect(useTabsStore.getState().activeTabId).toBe("2")
  })

  it("does not reuse an empty tab that has run something", async () => {
    activate("a")
    useTabsStore.setState({
      tabs: [
        {
          kind: "query",
          id: "1",
          title: "Query 1",
          queryText: "",
          database: "analytics",
        },
      ],
      activeTabId: "1",
    })
    useSessionStore.getState().patch("1", { sessionId: "s1" })
    const user = userEvent.setup()
    renderPanel()

    // The select shows analytics for this tab; pick the own database, then back.
    await pick(user, "postgres")
    await pick(user, "analytics")

    expect(useTabsStore.getState().tabs.length).toBeGreaterThanOrEqual(3)
  })
})
