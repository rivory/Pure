import { EditorView } from "@codemirror/view"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppError, connections, query } from "@/api"
import { Toaster } from "@/shared/ui/sonner"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { holdsRun } from "./filter-rows"
import { QueryTabs } from "./query-tabs"
import { useExportStore } from "./results/export-store"
import { stagedCount, useStagedStore } from "./results/staged-store"
import { useSessionStore } from "./session-store"
import { useTabsStore } from "./tabs-store"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn() },
  query: {
    openSession: vi.fn(),
    closeSession: vi.fn(),
    run: vi.fn(),
    getSortedPage: vi.fn(),
    newRunId: vi.fn(),
    statements: vi.fn(),
    hold: vi.fn(),
    conditions: vi.fn(),
    filter: vi.fn(),
  },
}))

const SQL = "select * from t limit 100"
const PAID = "select * from t where status = 'paid' limit 100"

const columns = [
  { name: "id", typeName: "int4", typeOid: 23, tableOid: 1, filterable: true },
  {
    name: "status",
    typeName: "text",
    typeOid: 25,
    tableOid: 1,
    filterable: true,
  },
  { name: "data", typeName: "jsonb", typeOid: 3802, tableOid: 1 },
]
const ROWS = [
  [1, "new", "{}"],
  [2, "paid", "{}"],
  [3, null, null],
]

let sets = 0
const ran = (over: Record<string, unknown>, txStatus = "idle") =>
  ({
    statements: [
      {
        index: 0,
        start: 0,
        end: 8,
        command: "SELECT",
        rowsAffected: 0,
        durationMs: 14,
        ...over,
      },
    ],
    skipped: 0,
    txStatus,
    durationMs: 14,
  }) as never
const result = (rows: unknown[][] = ROWS, txStatus?: string) =>
  ran(
    {
      set: {
        id: `set-${++sets}`,
        columns,
        rows,
        rowCount: rows.length,
        truncated: false,
        edit: {
          table: "public.t",
          canDelete: true,
          columns: columns.map((_, i) => ({ attnum: i + 1, editable: true })),
        },
      },
    },
    txStatus,
  )
const failed = (txStatus?: string) =>
  ran(
    { error: { code: "X", sqlState: "42703", message: "no x", position: -1 } },
    txStatus,
  )

// The tab after a run of its text.
async function show(text = SQL, first = result()) {
  vi.mocked(query.run).mockResolvedValueOnce(first)
  useTabsStore.setState({
    tabs: [
      {
        kind: "query",
        id: "t1",
        title: "Query 1",
        queryText: text,
        database: "shop",
      },
    ],
    activeTabId: "t1",
  })
  const user = userEvent.setup()
  renderWithProviders(
    <>
      <QueryTabs selectedConnection={makeConnection({ uuid: "conn-1" })} />
      <Toaster />
    </>,
  )
  await user.click(screen.getByRole("button", { name: /^Run/ }))
  await waitFor(() =>
    expect(useSessionStore.getState().runs.t1?.phase).toBe("done"),
  )
  return user
}

const view = () =>
  EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!)!
const text = () => view().state.doc.toString()
const cell = (row: number, column: number) => {
  const lines = document.querySelectorAll("[data-rows] tbody tr")
  return lines[row].querySelectorAll<HTMLElement>("td[data-column]")[column]
}
const menu = (row: number, column: number) => {
  fireEvent.contextMenu(cell(row, column))
  return screen.getByRole("menu")
}
const choose = async (
  user: ReturnType<typeof userEvent.setup>,
  row: number,
  column: number,
  name: string,
) =>
  user.click(
    within(menu(row, column)).getByRole("menuitem", { name: new RegExp(name) }),
  )
// An open menu hides the rest.
const chips = () =>
  screen.queryByRole("group", { name: "Conditions", hidden: true })
const lastRun = () => vi.mocked(query.run).mock.lastCall?.[2]

beforeEach(() => {
  vi.resetAllMocks()
  useSessionStore.setState({ runs: {} })
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useStagedStore.setState(useStagedStore.getInitialState(), true)
  useExportStore.setState(useExportStore.getInitialState(), true)
  let n = 0
  vi.mocked(query.newRunId).mockImplementation(() => `run-${++n}`)
  vi.mocked(connections.list).mockResolvedValue([])
  vi.mocked(query.openSession).mockResolvedValue("session-1")
  vi.mocked(query.closeSession).mockResolvedValue()
  vi.mocked(query.hold).mockResolvedValue()
  vi.mocked(query.statements).mockImplementation(async (script) => {
    const first = script.indexOf(";")
    return [
      { sql: script.slice(0, first), start: 0, end: first },
      {
        sql: script.slice(first + 2),
        start: first + 2,
        end: script.length,
      },
    ]
  })
  // Enough for these tests; Go has its own.
  vi.mocked(query.conditions).mockImplementation(async (sql) => {
    const where = / where (.*?)(?: limit .*)?$/.exec(sql)?.[1]
    return where ? where.split(" and ") : []
  })
  vi.mocked(query.filter).mockResolvedValue(PAID)
})

describe("filtering by a cell", () => {
  it.each([
    ["Filter by this value", "include"],
    ["Exclude this value", "exclude"],
  ])("%s changes the SQL and runs it", async (name, kind) => {
    const user = await show()
    vi.mocked(query.run).mockResolvedValueOnce(result([ROWS[1]]))

    await choose(user, 1, 1, name)

    await waitFor(() => expect(lastRun()).toBe(PAID))
    expect(query.filter).toHaveBeenCalledWith("session-1", SQL, {
      kind,
      resultId: `set-${sets - 1}`,
      row: 1,
      column: 1,
    })
    expect(text()).toBe(PAID)
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ queryText: PAID })
    expect(await screen.findByText("status = 'paid'")).toBeInTheDocument()
    expect(
      useSessionStore.getState().runs.t1.selection[`set-${sets}`],
    ).toBeUndefined()
  })

  it("is offered for NULL, and not for a column it cannot be done for", async () => {
    const user = await show()

    expect(within(menu(2, 2)).queryByText(/this value/)).toBeNull()
    await user.keyboard("{Escape}")

    const isNull = "select * from t where status is null limit 100"
    vi.mocked(query.filter).mockResolvedValue(isNull)
    vi.mocked(query.run).mockResolvedValueOnce(result([ROWS[2]]))
    await choose(user, 2, 1, "Filter by")
    expect(await screen.findByText("status is null")).toBeInTheDocument()
    expect(text()).toBe(isNull)
  })

  it("is one change that undo takes back", async () => {
    const user = await show()
    vi.mocked(query.run).mockResolvedValueOnce(result([ROWS[1]]))
    await choose(user, 1, 1, "Filter by")
    await waitFor(() => expect(text()).toBe(PAID))

    fireEvent.keyDown(view().contentDOM, { key: "z", ctrlKey: true })

    expect(text()).toBe(SQL)
  })

  it("changes its own statement among others, and keeps the cursor", async () => {
    const other = "; select 2"
    const user = await show(SQL + other)
    expect(lastRun()).toBe(SQL)
    act(() => view().dispatch({ selection: { anchor: SQL.length } }))
    vi.mocked(query.run).mockResolvedValueOnce(result([ROWS[1]]))

    await choose(user, 1, 1, "Filter by")

    await waitFor(() => expect(text()).toBe(PAID + other))
    expect(view().state.selection.main.head).toBe(PAID.length)
  })

  it("keeps the sort", async () => {
    vi.mocked(query.getSortedPage).mockResolvedValue({
      rows: [ROWS[1]],
      offset: 0,
      total: 1,
      rowIds: [0],
    } as never)
    const user = await show()
    await user.click(screen.getByRole("button", { name: /^id/ }))
    vi.mocked(query.run).mockResolvedValueOnce(result([ROWS[1]]))

    await choose(user, 0, 1, "Filter by")

    await waitFor(() =>
      expect(query.getSortedPage).toHaveBeenLastCalledWith(
        `set-${sets}`,
        0,
        1,
        0,
        false,
      ),
    )
    expect(screen.getByRole("columnheader", { name: /^id/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    )
  })

  it("cannot be done once the SQL was edited", async () => {
    await show(PAID)
    await screen.findByText("status = 'paid'")

    act(() => view().dispatch({ changes: { from: 0, insert: "x" } }))

    expect(
      within(menu(1, 1)).getByRole("menuitem", { name: /Filter by/ }),
    ).toHaveAttribute("aria-disabled", "true")
    expect(
      within(chips()!).getByRole("button", { hidden: true }),
    ).toBeDisabled()
  })

  it("leaves text typed while it was worked out", async () => {
    let answer: (sql: string) => void = () => undefined
    vi.mocked(query.filter).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    )
    const user = await show()
    await choose(user, 1, 1, "Filter by")
    act(() => view().dispatch({ changes: { from: 0, insert: "-- x\n" } }))

    await act(async () => answer(PAID))

    expect(text()).toBe("-- x\n" + SQL)
    expect(query.run).toHaveBeenCalledTimes(1)
  })

  it("says why it was refused, and changes nothing", async () => {
    vi.mocked(query.filter).mockRejectedValue(
      new AppError("VALIDATION", "This value is too long to filter by."),
    )
    const user = await show()

    await choose(user, 1, 1, "Filter by")

    expect(
      await screen.findByText("This value is too long to filter by."),
    ).toBeInTheDocument()
    expect(text()).toBe(SQL)
    expect(query.run).toHaveBeenCalledTimes(1)
  })
})

describe("with changes staged", () => {
  const stage = () =>
    act(() =>
      useStagedStore
        .getState()
        .stageCell(
          { tabId: "t1", setId: `set-${sets}`, row: 0, column: 1 },
          "x",
          "new",
        ),
    )

  it("asks before the text changes", async () => {
    const user = await show()
    stage()
    await choose(user, 1, 1, "Filter by")
    const ask = await screen.findByRole("alertdialog")
    expect(text()).toBe(SQL)

    await user.click(within(ask).getByRole("button", { name: /Keep/ }))
    expect(text()).toBe(SQL)
    expect(stagedCount("t1")).toBe(1)

    await choose(user, 1, 1, "Filter by")
    vi.mocked(query.run).mockResolvedValueOnce(result([ROWS[1]]))
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: /Discard/,
      }),
    )
    await waitFor(() => expect(lastRun()).toBe(PAID))
    expect(text()).toBe(PAID)
    expect(stagedCount("t1")).toBe(0)
  })

  it("waits for an export of all the rows", async () => {
    const user = await show()
    useExportStore.setState({
      job: { id: "j", tabId: "t1", allRows: true, hidden: true } as never,
    })

    await choose(user, 1, 1, "Filter by")

    expect(query.filter).not.toHaveBeenCalled()
    expect(text()).toBe(SQL)
  })
})

describe("the conditions", () => {
  const BOTH = "select * from t where a = 1 and b = 2"

  it("shows those written by hand, and takes one away", async () => {
    const user = await show(BOTH)
    await screen.findByText("b = 2")
    vi.mocked(query.filter).mockResolvedValue("select * from t where a = 1")
    vi.mocked(query.run).mockResolvedValueOnce(result())

    await user.click(screen.getByRole("button", { name: "Remove b = 2" }))

    await waitFor(() => expect(screen.queryByText("b = 2")).toBeNull())
    expect(query.filter).toHaveBeenCalledWith("session-1", BOTH, {
      kind: "remove",
      condition: 1,
    })
    expect(text()).toBe("select * from t where a = 1")
    expect(screen.getByText("a = 1")).toBeInTheDocument()
    // One is taken away with its own button.
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull()
  })

  it.each([
    ["without rows", () => result([])],
    ["after an error", () => failed()],
  ])("stays %s, and can be cleared", async (_, outcome) => {
    const user = await show(BOTH, outcome())
    vi.mocked(query.filter).mockResolvedValue("select * from t")
    vi.mocked(query.run).mockResolvedValueOnce(result())

    await user.click(
      await screen.findByRole("button", { name: "Clear filters" }),
    )

    await waitFor(() => expect(lastRun()).toBe("select * from t"))
    await waitFor(() => expect(chips()).toBeNull())
    expect(cell(0, 1)).toHaveTextContent("new")
  })

  it("cannot be changed in a failed transaction", async () => {
    await show(BOTH, failed("failed"))

    expect(
      await screen.findByRole("button", { name: "Clear filters" }),
    ).toBeDisabled()
  })
})

describe("holdsRun", () => {
  it.each([
    ["select 1", "", "select 1", true],
    ["select 1 \n", "", "select 1", true],
    ["select 1; select 2", "", "select 1", true],
    ["select 1; select 2", "select 1; ", "select 2", true],
    ["select 1;\nselect 2", "", "select 1;", true],
    // The statement goes on after what was selected and run.
    ["select * from t where a", "", "select * from t", false],
    ["select 12", "", "select 1", false],
    ["select 2", "", "select 1", false],
  ])("%j holds what was run: %j, %j", (now, sqlBefore, sql, want) => {
    expect(holdsRun(now, { sql, sqlBefore })).toBe(want)
  })
})
