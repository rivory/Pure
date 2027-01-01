import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  AppError,
  connections,
  history,
  query,
  saved as savedApi,
  schema,
  type DeletedQuery,
} from "@/api"
import App from "@/App"
import { useUiStore } from "@/app/ui-store"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnectionStore } from "@/features/connections/store"
import { useThemeStore } from "@/features/settings/theme-store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeConnection, makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { useCommandRegistry } from "./registry"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: {
    list: vi.fn(),
    add: vi.fn(),
    update: vi.fn(),
    setActive: vi.fn(),
  },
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
    newRunId: () => "run",
    openSession: vi.fn(),
    closeSession: vi.fn(),
    closeAllSessions: vi.fn(),
    statements: vi.fn(),
  },
  // Plain functions: resetting the mocks leaves them answering.
  tabs: { loadTabs: async () => [], saveTabs: async () => {} },
  appWindow: { titleBarDoubleClick: vi.fn() },
}))

beforeEach(() => {
  vi.resetAllMocks()
  // sonner shows those of the last test again.
  toast.dismiss()
  vi.mocked(connections.list).mockResolvedValue([])
  vi.mocked(schema.getSnapshot).mockResolvedValue(makeSnapshot())
  vi.mocked(schema.listDatabaseNames).mockResolvedValue([])
  vi.mocked(history.search).mockResolvedValue([])
  vi.mocked(savedApi.search).mockResolvedValue([])
  vi.mocked(query.closeAllSessions).mockResolvedValue(undefined)
  vi.mocked(query.statements).mockResolvedValue([])
  useCommandRegistry.setState({ commands: {} })
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useUiStore.setState(useUiStore.getInitialState(), true)
  // These tests drive the app, not the Welcome screen.
  useUiStore.setState({ view: "app" })
  useThemeStore.getState().setTheme("dark")
})

const saved = makeConnection({ database: "shop" })

const searchButton = () =>
  screen.getByRole("button", { name: /Search tables, queries and actions/ })
const palette = () => screen.queryByRole("dialog", { name: "Command palette" })
const input = () => screen.getByRole("combobox")
const options = () => screen.queryAllByRole("option")
const optionNames = () => options().map((o) => o.textContent)
const selected = () =>
  options().find((o) => o.getAttribute("aria-selected") === "true")

async function renderApp() {
  const user = userEvent.setup()
  renderWithProviders(<App />)
  // The window shows once the saved tabs are loaded.
  await screen.findByRole("tab", { name: "Query 1" })
  return user
}

async function openWithKeys(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard("{Meta>}p{/Meta}")
  await screen.findByRole("dialog", { name: "Command palette" })
}

describe("command palette", () => {
  it("Cmd+P opens it with the input focused, the groups and the footer hints", async () => {
    const user = await renderApp()

    await openWithKeys(user)

    expect(input()).toHaveFocus()
    expect(input()).toHaveAttribute(
      "placeholder",
      "Search tables and queries, or type > for commands",
    )
    const dialog = palette()!
    expect(within(dialog).getByText("Tabs")).toBeInTheDocument()
    expect(within(dialog).getByText("Connections")).toBeInTheDocument()
    expect(within(dialog).getByText("View")).toBeInTheDocument()
    expect(optionNames()).toEqual([
      expect.stringContaining("New query tab"),
      expect.stringContaining("Close tab"),
      expect.stringContaining("Save query"),
      expect.stringContaining("Save query as"),
      expect.stringContaining("Run statement at the cursor"),
      expect.stringContaining("Run the selection, or everything"),
      expect.stringContaining("Format query"),
      expect.stringContaining("Explain query"),
      expect.stringContaining("Switch connection"),
      expect.stringContaining("New connection"),
      expect.stringContaining("Toggle theme"),
      expect.stringContaining("Settings"),
      expect.stringContaining("Toggle sidebar"),
    ])
    expect(within(dialog).getByText("move")).toBeInTheDocument()
    expect(within(dialog).getByText("run")).toBeInTheDocument()
    expect(within(dialog).getByText("close")).toBeInTheDocument()
  })

  it("shows the shortcut of a command as a keycap, and the hint of the sidebar's own key", async () => {
    const user = await renderApp()

    await openWithKeys(user)

    const keycap = (name: string) =>
      screen
        .getByRole("option", { name: new RegExp(name) })
        .querySelector("kbd")
    expect(keycap("New query tab")).toHaveTextContent(/^(⌘N|Ctrl N)$/)
    expect(keycap("Toggle sidebar")).toHaveTextContent(/^(⌘B|Ctrl B)$/)
    expect(keycap("Switch connection")).toBeNull()
  })

  it("the second Cmd+P closes it", async () => {
    const user = await renderApp()
    await openWithKeys(user)

    await user.keyboard("{Meta>}p{/Meta}")

    await waitFor(() => expect(palette()).toBeNull())
  })

  it("the top bar button opens it", async () => {
    const user = await renderApp()

    await user.click(searchButton())

    expect(
      await screen.findByRole("dialog", { name: "Command palette" }),
    ).toBeInTheDocument()
    expect(input()).toHaveFocus()
  })

  it("filters by title, by group and by keyword", async () => {
    const user = await renderApp()
    await openWithKeys(user)

    await user.type(input(), "theme")
    expect(optionNames()).toEqual([expect.stringContaining("Toggle theme")])

    await user.clear(input())
    await user.type(input(), "view")
    expect(optionNames()).toEqual([
      expect.stringContaining("Toggle theme"),
      expect.stringContaining("Settings"),
      expect.stringContaining("Toggle sidebar"),
    ])

    await user.clear(input())
    await user.type(input(), "postgres")
    expect(optionNames()).toEqual([expect.stringContaining("New connection")])
  })

  it("shows the empty state when nothing matches, and the list again when the text is cleared", async () => {
    const user = await renderApp()
    await openWithKeys(user)

    await user.type(input(), "zzzz")

    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument()
    expect(options()).toHaveLength(0)

    await user.clear(input())
    expect(screen.queryByText(/Nothing matches/)).not.toBeInTheDocument()
    expect(options()).toHaveLength(13)
  })

  it("the arrow keys move the selection and Enter runs the selected command", async () => {
    const user = await renderApp()
    await openWithKeys(user)
    expect(selected()).toHaveTextContent("New query tab")

    await user.keyboard(
      "{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}",
    )
    expect(selected()).toHaveTextContent("Toggle theme")
    await user.keyboard("{ArrowUp}")
    expect(selected()).toHaveTextContent("New connection")
    await user.keyboard("{ArrowDown}{Enter}")

    await waitFor(() => expect(useThemeStore.getState().theme).toBe("light"))
    expect(palette()).toBeNull()
  })

  it("Enter on a typed search closes the palette and then runs the command", async () => {
    const user = await renderApp()
    await openWithKeys(user)

    await user.type(input(), "new query")
    await user.keyboard("{Enter}")

    await waitFor(() => expect(palette()).toBeNull())
    expect(useTabsStore.getState().tabs).toHaveLength(2)
    expect(useUiStore.getState().paletteOpen).toBe(false)
  })

  it("a click on a row runs it", async () => {
    const user = await renderApp()
    await openWithKeys(user)

    await user.click(screen.getByRole("option", { name: /Toggle sidebar/ }))

    await waitFor(() => expect(useUiStore.getState().sidebarOpen).toBe(false))
    expect(palette()).toBeNull()
  })

  it("Escape closes it and the focus goes back to the button that opened it", async () => {
    const user = await renderApp()
    await user.click(searchButton())
    await screen.findByRole("dialog", { name: "Command palette" })

    await user.keyboard("{Escape}")

    await waitFor(() => expect(palette()).toBeNull())
    expect(searchButton()).toHaveFocus()
    expect(useTabsStore.getState().tabs).toHaveLength(1)
  })

  it("closed with Escape after Cmd+P, the focus goes back to the element that had it", async () => {
    const user = await renderApp()
    const tab = screen.getByRole("tab", { name: "Query 1" })
    tab.focus()
    await openWithKeys(user)

    await user.keyboard("{Escape}")

    await waitFor(() => expect(palette()).toBeNull())
    expect(tab).toHaveFocus()
  })

  it("a command that does not open a dialog leaves the focus where it was", async () => {
    const user = await renderApp()
    await user.click(searchButton())
    await screen.findByRole("dialog", { name: "Command palette" })

    await user.type(input(), "theme{Enter}")

    await waitFor(() => expect(palette()).toBeNull())
    expect(searchButton()).toHaveFocus()
  })

  it("Switch connection opens the list of connections with the focus inside it", async () => {
    const user = await renderApp()
    await openWithKeys(user)

    await user.type(input(), "switch{Enter}")

    const dialog = await screen.findByRole("dialog", { name: "Connections" })
    expect(palette()).toBeNull()
    expect(useUiStore.getState().connectionsDialog).toBe("list")
    await waitFor(() =>
      expect(dialog).toContainElement(document.activeElement as HTMLElement),
    )
  })

  it("New connection opens the form with the focus inside it, and Escape gives the focus back to the opener", async () => {
    const user = await renderApp()
    await user.click(searchButton())
    await screen.findByRole("dialog", { name: "Command palette" })

    await user.type(input(), "new connection{Enter}")

    const dialog = await screen.findByRole("dialog", { name: "New connection" })
    expect(useUiStore.getState().connectionsDialog).toBe("add")
    await waitFor(() =>
      expect(dialog).toContainElement(document.activeElement as HTMLElement),
    )

    await user.keyboard("{Escape}")

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "New connection" }),
      ).toBeNull(),
    )
    expect(useUiStore.getState().connectionsDialog).toBeNull()
    await waitFor(() => expect(searchButton()).toHaveFocus())
  })

  it("lists a command another part of the app registers, and not one that is disabled", async () => {
    const user = await renderApp()
    const run = vi.fn()
    useCommandRegistry.getState().register([
      { id: "t.go", group: "view", title: "Go to orders", run },
      {
        id: "t.off",
        group: "view",
        title: "Go to nothing",
        run,
        enabled: () => false,
      },
    ])
    await openWithKeys(user)

    expect(optionNames().join()).toContain("Go to orders")
    expect(optionNames().join()).not.toContain("Go to nothing")

    await user.type(input(), "go to orders{Enter}")
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1))
  })

  it("a command that throws is logged and does not break the palette", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const user = await renderApp()
    useCommandRegistry.getState().register([
      {
        id: "t.bad",
        group: "view",
        title: "Broken thing",
        run: () => {
          throw new Error("boom")
        },
      },
    ])
    await openWithKeys(user)

    await user.type(input(), "broken{Enter}")

    await waitFor(() => expect(error).toHaveBeenCalled())
    expect(palette()).toBeNull()
    error.mockRestore()
  })

  it("opens again with an empty search", async () => {
    const user = await renderApp()
    await openWithKeys(user)
    await user.type(input(), "theme")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(palette()).toBeNull())

    await openWithKeys(user)

    expect(input()).toHaveValue("")
    expect(options()).toHaveLength(13)
  })
})

describe("past queries", () => {
  const entry = (over: Record<string, unknown>) => ({
    id: 1,
    connectionId: connectionKey(saved),
    database: "shop",
    sql: "select *\n  from orders",
    startedAt: Date.now(),
    durationMs: 3,
    rows: 11,
    error: "",
    ...over,
  })

  async function searching() {
    vi.mocked(connections.list).mockResolvedValue([saved])
    vi.mocked(history.search).mockResolvedValue([
      entry({}),
      entry({ id: 2, sql: "drop table x", error: "nope" }),
    ])
    const user = await renderApp()
    await openWithKeys(user)
    await within(palette()!).findByText("History")
    return user
  }

  it("lists them, and opens one in a new tab without running it", async () => {
    const user = await searching()

    expect(optionNames()).toEqual([
      expect.stringMatching(/select \* from orders.*today.*11 rows/),
      expect.stringMatching(/drop table x.*failed/),
    ])
    await user.keyboard("{Enter}")

    await waitFor(() => expect(palette()).toBeNull())
    const { tabs, activeTabId } = useTabsStore.getState()
    expect(tabs.find((t) => t.id === activeTabId)).toMatchObject({
      queryText: "select *\n  from orders",
      database: "shop",
      connectionId: connectionKey(saved),
    })
    expect(query.run).not.toHaveBeenCalled()
  })

  it("gives way to commands after >", async () => {
    const user = await searching()

    await user.type(input(), ">")

    expect(within(palette()!).queryByText("History")).toBeNull()
    expect(optionNames()[0]).toContain("New query tab")
    await user.type(input(), "sidebar")
    expect(optionNames()).toEqual([expect.stringContaining("Toggle sidebar")])
  })

  it("is opened for commands with Shift", async () => {
    const user = await renderApp()

    await user.keyboard("{Meta>}{Shift>}p{/Shift}{/Meta}")

    await screen.findByRole("dialog", { name: "Command palette" })
    expect(input()).toHaveValue(">")
  })
})

describe("saved queries", () => {
  const report = () => ({
    id: 7,
    connectionId: connectionKey(saved),
    name: "Late orders",
    sql: "select * from orders",
    savedAt: 0,
  })

  const deletion = () =>
    ({
      query: report(),
      origin: "user",
      createdAt: "c",
      updatedAt: "u",
    }) as DeletedQuery

  async function app() {
    vi.mocked(connections.list).mockResolvedValue([saved])
    vi.mocked(savedApi.search).mockResolvedValue([report()])
    useConnectionStore.getState().select(connectionKey(saved))
    return renderApp()
  }
  const active = () => {
    const { tabs, activeTabId } = useTabsStore.getState()
    return tabs.find((t) => t.id === activeTabId)!
  }

  it("names a new one with Cmd+S, then saves it in place", async () => {
    const user = await app()
    vi.mocked(savedApi.save).mockImplementation(async (q) => ({
      ...q,
      id: q.id || 7,
      savedAt: 0,
    }))
    useTabsStore.getState().updateQueryTab("1", { queryText: "select 1" })

    await user.keyboard("{Meta>}s{/Meta}")
    await user.type(await screen.findByRole("textbox", { name: "Name" }), "One")
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(active().title).toBe("One"))
    useTabsStore.getState().updateQueryTab("1", { queryText: "select 2" })
    await user.keyboard("{Meta>}s{/Meta}")

    await waitFor(() =>
      expect(savedApi.save).toHaveBeenLastCalledWith({
        id: 7,
        connectionId: connectionKey(saved),
        name: "One",
        sql: "select 2",
      }),
    )
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("is opened once from the palette", async () => {
    const user = await app()

    await openWithKeys(user)
    await user.click(await screen.findByRole("option", { name: /Late orders/ }))
    await waitFor(() => expect(active().title).toBe("Late orders"))
    await openWithKeys(user)
    await user.click(await screen.findByRole("option", { name: /Late orders/ }))

    await waitFor(() => expect(palette()).toBeNull())
    expect(useTabsStore.getState().tabs).toHaveLength(2)
  })

  it("is deleted after a confirmation, and its tab no longer saves over it", async () => {
    const user = await app()
    vi.mocked(savedApi.remove).mockResolvedValue(deletion())
    useTabsStore.getState().setSaved("1", 7, "Late orders")

    await openWithKeys(user)
    await user.click(
      await screen.findByRole("button", { name: "Delete Late orders" }),
    )
    await user.click(await screen.findByRole("button", { name: "Delete" }))

    await waitFor(() => expect(savedApi.remove).toHaveBeenCalledWith(7))
    await waitFor(() => expect(active()).not.toHaveProperty("savedId", 7))
  })

  // Deletes the query of the active tab, up to the toast.
  async function deleteIt() {
    const user = await app()
    vi.mocked(savedApi.remove).mockResolvedValue(deletion())
    useTabsStore.getState().setSaved("1", 7, "Late orders")
    await openWithKeys(user)
    await user.click(
      await screen.findByRole("button", { name: "Delete Late orders" }),
    )
    await user.click(await screen.findByRole("button", { name: "Delete" }))
    await screen.findByText('Deleted "Late orders".')
    return user
  }

  it("comes back with Undo, and its tab saves to it again", async () => {
    const user = await deleteIt()
    // Under another id, when a newer query has the old one.
    vi.mocked(savedApi.restore).mockResolvedValue({ ...report(), id: 9 })

    await user.click(screen.getByRole("button", { name: "Undo" }))

    await screen.findByText('"Late orders" is back.')
    expect(savedApi.restore).toHaveBeenCalledWith(deletion())
    expect(active()).toMatchObject({ savedId: 9, title: "Late orders" })
  })

  it("stays within reach when its name was taken before Undo", async () => {
    const user = await deleteIt()
    vi.mocked(savedApi.restore)
      .mockRejectedValueOnce(new AppError("VALIDATION", "That name is used."))
      .mockResolvedValueOnce(report())

    await user.click(screen.getByRole("button", { name: "Undo" }))
    await screen.findByText('Could not bring back "Late orders"')
    expect(screen.getByText("That name is used.")).toBeInTheDocument()
    expect(active()).not.toHaveProperty("savedId", 7)
    await user.click(screen.getByRole("button", { name: "Try again" }))

    await waitFor(() => expect(active()).toHaveProperty("savedId", 7))
  })

  const field = () => screen.getByRole("textbox", { name: "New name" })

  it("is renamed with F2, and so is its tab", async () => {
    const user = await app()
    useTabsStore.getState().setSaved("1", 7, "Late orders")
    vi.mocked(savedApi.rename).mockResolvedValue(undefined)
    await openWithKeys(user)
    await screen.findByRole("option", { name: /Late orders/ })

    await user.keyboard("{F2}")
    expect(field()).toHaveFocus()
    // The whole name is selected: typing replaces it.
    vi.mocked(savedApi.search).mockResolvedValue([
      { ...report(), name: "Overdue" },
    ])
    await user.keyboard("Overdue{Enter}")

    await waitFor(() => expect(input()).toHaveFocus())
    expect(savedApi.rename).toHaveBeenCalledWith(7, "Overdue")
    expect(active().title).toBe("Overdue")
    await waitFor(() => expect(selected()).toHaveTextContent("Overdue"))

    await user.click(screen.getByRole("button", { name: "Undo" }))
    await waitFor(() =>
      expect(savedApi.rename).toHaveBeenLastCalledWith(7, "Late orders"),
    )
    await waitFor(() => expect(active().title).toBe("Late orders"))
  })

  it("is renamed with its button, which says why a name is refused", async () => {
    const user = await app()
    vi.mocked(savedApi.rename).mockRejectedValue(
      new AppError("VALIDATION", "A saved query is already called that."),
    )
    await openWithKeys(user)
    await user.click(
      await screen.findByRole("button", { name: "Rename Late orders" }),
    )

    await user.clear(field())
    await user.keyboard("{Enter}")
    expect(screen.getByRole("alert")).toHaveTextContent("Type a name.")
    expect(savedApi.rename).not.toHaveBeenCalled()

    await user.type(field(), "Taken")
    expect(screen.queryByRole("alert")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Rename" }))
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("already called"),
    )
    expect(field()).toHaveFocus()
    expect(field()).toHaveAccessibleDescription(/already called/)
  })

  it("keeps its name on Escape, which leaves the palette open", async () => {
    const user = await app()
    await openWithKeys(user)
    await screen.findByRole("option", { name: /Late orders/ })
    await user.keyboard("{F2}x{Escape}")

    expect(screen.queryByRole("textbox", { name: "New name" })).toBeNull()
    expect(palette()).not.toBeNull()
    expect(input()).toHaveFocus()
    expect(savedApi.rename).not.toHaveBeenCalled()

    await user.keyboard("{Escape}")
    await waitFor(() => expect(palette()).toBeNull())
  })
})

describe("tables in the palette", () => {
  async function search() {
    vi.mocked(connections.list).mockResolvedValue([saved])
    vi.mocked(schema.getSnapshot).mockResolvedValue(
      makeSnapshot([
        {
          name: "public",
          tables: [
            { name: "orders", columns: ["id", "email"] },
            { name: "late_orders", kind: "view" },
          ],
        },
      ]),
    )
    vi.mocked(query.openSession).mockResolvedValue("s")
    vi.mocked(query.run).mockResolvedValue({
      statements: [],
      skipped: 0,
      txStatus: "idle",
      durationMs: 0,
    } as never)
    useConnectionStore.getState().select(connectionKey(saved))
    const user = await renderApp()
    await openWithKeys(user)
    return user
  }
  const activeTab = () => {
    const { tabs, activeTabId } = useTabsStore.getState()
    return tabs.find((t) => t.id === activeTabId)!
  }

  it("are found by name or column, and show their structure with Alt+Enter", async () => {
    const user = await search()

    await user.type(input(), "email")
    await waitFor(() =>
      expect(optionNames()).toEqual([
        expect.stringMatching(/public\.orders.*column email/),
      ]),
    )
    await user.keyboard("{Alt>}{Enter}{/Alt}")

    await waitFor(() => expect(palette()).toBeNull())
    expect(activeTab()).toMatchObject({ kind: "table", table: "orders" })
  })

  it("open with their rows on Enter, names that start with the text first", async () => {
    const user = await search()

    await user.type(input(), "orders")
    await waitFor(() => expect(options()).toHaveLength(2))
    await user.keyboard("{Enter}")

    await waitFor(() => expect(palette()).toBeNull())
    expect(activeTab()).toMatchObject({
      kind: "query",
      queryText: 'select * from "public"."orders" limit 100;',
    })
  })

  it("are listed before anything is typed, above the saved queries", async () => {
    vi.mocked(savedApi.search).mockResolvedValue(
      [1, 2, 3, 4].map((id) => ({
        id,
        name: `Kept ${id}`,
        connectionId: connectionKey(saved),
        sql: "select 1",
      })) as never,
    )
    await search()

    await waitFor(() => expect(options()).toHaveLength(5))
    expect(optionNames()).toEqual([
      expect.stringContaining("public.orders"),
      expect.stringContaining("public.late_orders"),
      expect.stringContaining("Kept 1"),
      expect.stringContaining("Kept 2"),
      expect.stringContaining("Kept 3"),
    ])
    expect(screen.getByText("Saved, type to find more")).toBeInTheDocument()
    expect(screen.getByText("Tables")).toBeInTheDocument()
  })
})
