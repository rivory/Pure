import { Profiler, type ComponentProps } from "react"
import { redo, undo } from "@codemirror/commands"
import { EditorView } from "@codemirror/view"
import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppError, connections, history, query, saved, schema } from "@/api"
import App from "@/App"
import { useUiStore } from "@/app/ui-store"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnectionStore } from "@/features/connections/store"
import { useSessionStore } from "@/features/sql/session-store"
import { useTabsStore, type Tab } from "@/features/sql/tabs-store"
import { makeConnection, makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"

// What a key typed in the editor draws again, in the whole window.

// The cells drawn, and how often anything at all in the window was.
const drawn = vi.hoisted(() => ({ cells: 0, window: 0 }))

vi.mock("@/features/sql/results/cell", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@/features/sql/results/cell")>()
  return {
    ...real,
    Cell: (props: ComponentProps<typeof real.Cell>) => {
      drawn.cells++
      return <real.Cell {...props} />
    },
  }
})
vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn(), setActive: vi.fn() },
  schema: { getSnapshot: vi.fn(), listDatabaseNames: vi.fn() },
  history: { search: vi.fn() },
  saved: { search: vi.fn() },
  query: {
    closeAllSessions: vi.fn(),
    statements: vi.fn(),
    openSession: vi.fn(),
    run: vi.fn(),
    newRunId: () => "run-1",
  },
  tabs: { loadTabs: async () => [], saveTabs: async () => {} },
}))

const connection = makeConnection()
const here = connectionKey(connection)
const COLUMNS = 10
const nothing = { cells: 0, window: 0 }

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.list).mockResolvedValue([connection])
  vi.mocked(connections.setActive).mockResolvedValue(undefined)
  vi.mocked(schema.getSnapshot).mockResolvedValue(
    makeSnapshot([{ name: "public", tables: [{ name: "orders" }] }]),
  )
  vi.mocked(schema.listDatabaseNames).mockResolvedValue([])
  vi.mocked(query.closeAllSessions).mockResolvedValue(undefined)
  vi.mocked(query.statements).mockImplementation(async (sql) => [
    { sql, start: 0, end: sql.length },
  ])
  vi.mocked(saved.search).mockResolvedValue([
    {
      id: 1,
      connectionId: here,
      name: "Late orders",
      sql: "select 1",
      savedAt: Date.now(),
    },
  ])
  vi.mocked(history.search).mockImplementation(
    async (_uuid, _needle, before) =>
      before
        ? []
        : [
            {
              id: 1,
              connectionId: here,
              database: "",
              sql: "select 1",
              startedAt: Date.now(),
              durationMs: 1,
              rows: 1,
              error: "",
            },
          ],
  )
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useUiStore.setState(useUiStore.getInitialState(), true)
  useSessionStore.setState(useSessionStore.getInitialState(), true)
  useUiStore.setState({ view: "app" })
  useConnectionStore.getState().select(here)
})

// The window, with the rows of a query in the first of its tabs.
async function open(rows: number, tabs: number, queryText = "select 1") {
  useTabsStore.setState({
    tabs: Array.from({ length: tabs }, (_, i): Tab => ({
      kind: "query",
      id: `${i + 1}`,
      title: `Query ${i + 1}`,
      queryText,
      database: "",
    })),
    activeTabId: "1",
  })
  renderWithProviders(
    <Profiler id="window" onRender={() => drawn.window++}>
      <App />
    </Profiler>,
  )
  await screen.findByRole("treeitem", { name: "orders" })
  // The window forgets the runs as it opens.
  act(() =>
    useSessionStore.getState().patch("1", {
      phase: "done",
      sql: "select 1",
      pageSize: rows,
      result: {
        statements: [
          {
            index: 0,
            command: "SELECT",
            durationMs: 1,
            set: {
              id: "set-1",
              columns: Array.from({ length: COLUMNS }, (_, c) => ({
                name: `c${c}`,
                typeOid: 25,
                typeName: "text",
                tableOid: 0,
              })),
              rows: Array.from({ length: rows }, (_, r) =>
                Array.from({ length: COLUMNS }, (_, c) => `${r}-${c}`),
              ),
              rowCount: rows,
              truncated: false,
            },
          },
        ],
        skipped: 0,
        txStatus: "idle",
        durationMs: 1,
      } as never,
    }),
  )
  screen.getByText(`${rows - 1}-${COLUMNS - 1}`)
}

const editor = () =>
  EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!)!
const kept = () => {
  const [tab] = useTabsStore.getState().tabs
  return tab.kind === "query" ? tab.queryText : null
}

// Types at the end of the editor, and tells what each key drew on average.
async function type(keys: string) {
  const view = editor()
  // What is still on its way after the start is not the keys'.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  Object.assign(drawn, nothing)
  for (const key of keys) {
    await act(async () =>
      view.dispatch({
        changes: { from: view.state.doc.length, insert: key },
        userEvent: "input.type",
      }),
    )
  }
  expect(kept()).toBe(view.state.doc.toString())
  return Object.fromEntries(
    Object.entries(drawn).map(([part, n]) => [part, n / keys.length]),
  )
}

describe("a key typed in the editor", () => {
  // 500 rows is the largest page: its first drawing is slow on a busy machine.
  it.each([
    [100, 1],
    [500, 5],
  ])(
    "draws nothing again with %i rows and %i tabs",
    async (rows, tabs) => {
      await open(rows, tabs)
      expect(await type(" + 1")).toEqual(nothing)
    },
    30_000,
  )

  it.each([
    ["Saved", "Saved queries"],
    ["History", "Past runs"],
  ])("does not draw the %s panel again", async (tab, list) => {
    await open(1, 1)
    await userEvent.setup().click(screen.getByRole("tab", { name: tab }))
    await waitFor(() =>
      expect(
        screen.getByRole("list", { name: list }),
      ).not.toBeEmptyDOMElement(),
    )
    expect(await type(" + 1")).toEqual(nothing)
  })

  it("turns Explain and Format on without drawing the rows again", async () => {
    await open(100, 1, "")
    const explain = screen.getByRole("button", { name: "Explain" })
    expect(explain).toBeDisabled()

    const { cells } = await type("s")
    expect(cells).toBe(0)
    expect(explain).toBeEnabled()
    expect(screen.getByRole("button", { name: "Format" })).toBeEnabled()
  })
})

describe("the text typed", () => {
  it("is undone, redone, and still there after another tab was open", async () => {
    await open(1, 2)
    await type(" + 1")
    await act(async () => void undo(editor()))
    expect(kept()).toBe("select 1")
    await act(async () => void redo(editor()))
    expect(kept()).toBe("select 1 + 1")

    act(() => useTabsStore.getState().setActive("2"))
    expect(editor().state.doc.toString()).toBe("select 1")
    act(() => useTabsStore.getState().setActive("1"))
    expect(editor().state.doc.toString()).toBe("select 1 + 1")
  })

  it("is what Run sends, and the selection of it", async () => {
    vi.mocked(query.openSession).mockResolvedValue("session-1")
    vi.mocked(query.run).mockRejectedValue(new AppError("INTERNAL", "refused"))
    const sent = (call: number) => vi.mocked(query.run).mock.calls[call][2]
    const user = userEvent.setup()
    await open(1, 1)
    await type(" + 1")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    await waitFor(() => expect(query.run).toHaveBeenCalledTimes(1))
    expect(sent(0)).toBe("select 1 + 1")

    act(() => editor().dispatch({ selection: { anchor: 7, head: 12 } }))
    await user.click(await screen.findByRole("button", { name: /^Run/ }))
    await waitFor(() => expect(query.run).toHaveBeenCalledTimes(2))
    expect(sent(1)).toBe("1 + 1")
  })

  it("takes the mark of an error away, and undoing it brings it back", async () => {
    await open(1, 1, "select nope")
    const error = { code: "DB", message: "no such column", position: 7 }
    act(() =>
      useSessionStore.getState().patch("1", {
        sql: "select nope",
        result: {
          statements: [{ index: 0, durationMs: 1, error }],
          skipped: 0,
          txStatus: "idle",
          durationMs: 1,
        } as never,
      }),
    )
    const marked = () =>
      document.querySelector(".cm-lintRange-error")?.textContent
    const goTo = () => screen.queryByRole("button", { name: /^Go to line/ })
    expect(marked()).toBe("nope")
    expect(goTo()).toBeVisible()

    await type("s")
    expect(marked()).toBeUndefined()
    expect(goTo()).toBeNull()

    await act(async () => void undo(editor()))
    expect(marked()).toBe("nope")
    expect(goTo()).toBeVisible()
  })
})
