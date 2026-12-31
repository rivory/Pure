import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppError, clipboard, connections, query } from "@/api"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { QueryPane } from "./query-pane"
import { explainTab, runTab } from "./run-controller"
import { useSessionStore } from "./session-store"
import { useTabsStore } from "./tabs-store"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn() },
  clipboard: { setText: vi.fn() },
  query: {
    openSession: vi.fn(),
    run: vi.fn(),
    explain: vi.fn(),
    cancel: vi.fn(),
    newRunId: vi.fn(),
    statements: vi.fn(),
  },
}))

function node(over: Record<string, unknown>) {
  return {
    depth: 0,
    parent: -1,
    title: "Limit",
    cost: 0,
    planRows: 0,
    rows: 0,
    removed: 0,
    loops: 0,
    totalMs: 0,
    selfMs: 0,
    slowest: false,
    ...over,
  }
}

function plan(over: Record<string, unknown> = {}) {
  return {
    nodes: [],
    analyzed: false,
    planningMs: 0,
    executionMs: 0,
    triggerMs: 0,
    json: "[]",
    ...over,
  } as never
}

const scan = { title: "Seq Scan on orders", relation: "orders", depth: 1 }

const estimate = plan({
  json: '[{"Plan": {}}]',
  nodes: [
    node({ title: "Sort", sortKey: "at DESC", cost: 1234.5, planRows: 11 }),
    node({ ...scan, filter: "(at > 1)", cost: 20.25, planRows: 1042 }),
  ],
})

const measured = plan({
  analyzed: true,
  planningMs: 0.2,
  executionMs: 4,
  nodes: [
    node({
      title: "Sort",
      sortKey: "at DESC",
      sortMethod: "top-N heapsort",
      rows: 11,
      loops: 1,
      totalMs: 4,
      selfMs: 1,
    }),
    node({
      ...scan,
      rows: 11,
      removed: 1031,
      loops: 3,
      totalMs: 3,
      selfMs: 3,
      slowest: true,
    }),
    node({ title: "Index Scan using i on t", depth: 1 }),
  ],
})

const failure = (code: string, sqlState: string, position = -1) =>
  plan({ error: { code, sqlState, message: "it broke", position } })

const rows = {
  statements: [
    {
      index: 0,
      start: 0,
      end: 8,
      command: "SELECT",
      rowsAffected: 0,
      durationMs: 14,
      set: {
        id: "set-1",
        columns: [{ name: "name", typeOid: 25, typeName: "text", tableOid: 0 }],
        rows: [["Hana"]],
        rowCount: 1,
        truncated: false,
      },
    },
  ],
  skipped: 0,
  txStatus: "idle",
  txStatements: 0,
  txStartedAt: 0,
  durationMs: 14,
  schemaChanged: false,
} as never

const state = () => useSessionStore.getState().runs.t1

function renderPane(text: string) {
  useTabsStore.setState({
    tabs: [
      {
        kind: "query",
        id: "t1",
        title: "Query 1",
        queryText: text,
        database: "",
      },
    ],
    activeTabId: "t1",
  })
  renderWithProviders(
    <QueryPane
      tabId="t1"
      selectedConnection={makeConnection({ uuid: "conn-1" as never })}
    />,
  )
  return userEvent.setup()
}

const button = (name: string | RegExp) => screen.getByRole("button", { name })

beforeEach(() => {
  vi.resetAllMocks()
  useSessionStore.setState({ runs: {} })
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  let n = 0
  vi.mocked(query.newRunId).mockImplementation(() => `run-${++n}`)
  vi.mocked(query.openSession).mockResolvedValue("session-1")
  vi.mocked(query.cancel).mockResolvedValue()
  vi.mocked(query.run).mockResolvedValue(rows)
  vi.mocked(query.statements).mockImplementation(async (script) => [
    { sql: script, start: 0, end: script.length } as never,
  ])
  vi.mocked(connections.list).mockResolvedValue([])
})

describe("the plan of a statement", () => {
  it("is an indented tree with its cost, and the query does not run", async () => {
    vi.mocked(query.explain).mockResolvedValue(estimate)
    const user = renderPane("select * from orders")

    await user.click(button("Explain"))

    const steps = await screen.findByRole("list", { name: "Steps of the plan" })
    const [sort, inner] = within(steps).getAllByRole("listitem")
    expect(sort).toHaveTextContent("Level 1: Sort (at DESC)")
    expect(sort).toHaveTextContent("cost 1,234.5, 11 rows")
    expect(inner).toHaveTextContent("Level 2: Seq Scan on orders")
    expect(inner).toHaveTextContent("Filter: (at > 1)")
    expect(
      screen.getByText("Every row of orders is read, then filtered."),
    ).toBeInTheDocument()
    expect(
      screen.getByText("Estimated, the query was not run"),
    ).toBeInTheDocument()
    expect(query.explain).toHaveBeenCalledWith(
      "session-1",
      "run-1",
      "select * from orders",
      false,
      false,
    )
    expect(query.run).not.toHaveBeenCalled()
    // Nothing ran, so there are no rows to switch to.
    expect(screen.queryByRole("button", { name: "Rows" })).toBeNull()
  })

  it("is measured with ANALYZE from the text explained, and goes back to the estimate", async () => {
    vi.mocked(query.explain)
      .mockResolvedValueOnce(estimate)
      .mockResolvedValueOnce(measured)
    const user = renderPane("select * from orders")
    await user.click(button("Explain"))
    await user.click(await screen.findByRole("button", { name: /ANALYZE/ }))

    const table = await screen.findByRole("table", {
      name: "Steps of the plan",
    })
    const [, sort, inner, never] = within(table).getAllByRole("row")
    expect(sort).toHaveTextContent("top-N heapsort on at DESC")
    expect(sort).not.toHaveTextContent("slowest step")
    expect(inner).toHaveTextContent("Level 2: Seq Scan on orders, slowest step")
    expect(inner).toHaveTextContent("removed 1,031 rows by the filter")
    expect(inner).toHaveTextContent("ran 3 times")
    expect(inner).toHaveTextContent("1,042 then 11")
    expect(inner).toHaveTextContent("75%")
    expect(never).toHaveTextContent("never ran")
    expect(
      screen.getByText(
        "Planning 0.2 ms, execution 4.0 ms. The slowest step is marked.",
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Measured. The query ran and any writes were rolled back.",
      ),
    ).toBeInTheDocument()
    expect(query.explain).toHaveBeenLastCalledWith(
      "session-1",
      "run-2",
      "select * from orders",
      true,
      false,
    )

    await user.click(button("Back to estimate"))
    expect(screen.getByRole("list")).toBeInTheDocument()
    expect(query.explain).toHaveBeenCalledTimes(2)
  })

  it("copies the JSON of the server", async () => {
    vi.mocked(query.explain).mockResolvedValue(estimate)
    const user = renderPane("select 1")
    await user.click(button("Explain"))
    await user.click(await screen.findByRole("button", { name: "Copy JSON" }))

    expect(clipboard.setText).toHaveBeenCalledWith('[{"Plan": {}}]')
  })

  it("shares the result area with the rows, until the next run", async () => {
    vi.mocked(query.explain).mockResolvedValue(estimate)
    const user = renderPane("select 1")
    await user.click(button(/^Run(?! with)/))
    expect(await screen.findByText("Hana")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Plan" })).toBeNull()

    await user.click(button("Explain"))
    await screen.findByRole("list")
    expect(button("Plan")).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByText("Hana")).toBeNull()

    await user.click(button("Rows"))
    expect(screen.getByText("Hana")).toBeInTheDocument()
    expect(button("Rows")).toHaveAttribute("aria-pressed", "true")
    await user.click(button("Plan"))
    expect(screen.getByRole("list")).toBeInTheDocument()

    await user.click(button(/^Run(?! with)/))
    expect(await screen.findByText("Hana")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Plan" })).toBeNull()
  })

  it("is asked for before a write is measured, with Cancel in focus", async () => {
    vi.mocked(query.explain)
      .mockResolvedValueOnce(estimate)
      .mockRejectedValueOnce(
        new AppError("CONFIRM_REQUIRED", "It writes.", {
          detail: "DELETE without WHERE affects every row",
        }),
      )
      .mockResolvedValueOnce(measured)
    const user = renderPane("delete from orders")
    await user.click(button("Explain"))
    await user.click(await screen.findByRole("button", { name: /ANALYZE/ }))

    const dialog = await screen.findByRole("alertdialog", {
      name: "Run this write to measure it?",
    })
    expect(dialog).toHaveTextContent(
      "It will be rolled back. Sequences and outside effects are not.",
    )
    expect(dialog).toHaveTextContent("DELETE without WHERE")
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus()

    await user.click(
      within(dialog).getByRole("button", { name: "Run and roll back" }),
    )
    await screen.findByRole("table")
    expect(query.explain).toHaveBeenLastCalledWith(
      "session-1",
      "run-3",
      "delete from orders",
      true,
      true,
    )
    expect(query.run).not.toHaveBeenCalled()
  })

  it("can be cancelled while it is measured, and tried again", async () => {
    let finish: (p: never) => void = () => undefined
    vi.mocked(query.explain)
      .mockResolvedValueOnce(estimate)
      .mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
      .mockResolvedValueOnce(measured)
    const user = renderPane("select pg_sleep(9)")
    await user.click(button("Explain"))
    await user.click(await screen.findByRole("button", { name: /ANALYZE/ }))

    await user.click(await screen.findByRole("button", { name: /^Cancel/ }))
    expect(query.cancel).toHaveBeenCalledWith("run-2")
    act(() => finish(failure("CANCELLED", "57014")))

    expect(await screen.findByText("Cancelled")).toBeInTheDocument()
    expect(button("Back to estimate")).toBeInTheDocument()
    await user.click(button("Try again"))
    expect(await screen.findByRole("table")).toBeInTheDocument()
  })

  it("says why there is none", async () => {
    vi.mocked(query.explain)
      .mockResolvedValueOnce(failure("INTERNAL", "42703", 7))
      .mockRejectedValueOnce(new AppError("VALIDATION", "One at a time."))
      .mockResolvedValueOnce(plan())
    const user = renderPane("select nope")

    await user.click(button("Explain"))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Query failed on line 1, column 8",
    )
    expect(button("Go to line 1")).toBeInTheDocument()

    await user.click(button("Explain"))
    expect(await screen.findByText("One at a time.")).toBeInTheDocument()

    await user.click(button("Explain"))
    expect(await screen.findByText(/gave no plan/)).toBeInTheDocument()
  })
})

describe("explainTab", () => {
  const statement = { sql: "select 1", before: "" }

  it("leaves the last run and the transaction as they were", async () => {
    await runTab("t1", "conn-1", "select 1")
    useSessionStore
      .getState()
      .patch("t1", { txStatus: "in_transaction", txStatements: 2 })
    const before = state()
    let finish: (p: never) => void = () => undefined
    vi.mocked(query.explain).mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    )

    const done = explainTab("t1", "conn-1", statement)
    await waitFor(() => expect(query.explain).toHaveBeenCalled())
    expect(state()).toMatchObject({ phase: "running", runId: "run-2" })
    // One at a time.
    await runTab("t1", "conn-1", "select 2")
    await explainTab("t1", "conn-1", statement)
    expect(query.run).toHaveBeenCalledTimes(1)
    expect(query.explain).toHaveBeenCalledTimes(1)
    finish(estimate)
    await done

    expect(state()).toMatchObject({
      phase: "done",
      runId: null,
      txStatus: "in_transaction",
      txStatements: 2,
      sql: "select 1",
    })
    expect(state().result).toBe(before.result)
  })

  it("keeps the plan and goes back when the user is asked", async () => {
    vi.mocked(query.explain).mockResolvedValueOnce(estimate)
    await explainTab("t1", "conn-1", statement)
    vi.mocked(query.explain).mockRejectedValueOnce(
      new AppError("CONFIRM_PRODUCTION", "It writes."),
    )

    await explainTab("t1", "conn-1", statement, { analyze: true })

    expect(state()).toMatchObject({
      phase: "idle",
      needsConfirm: { analyze: true, production: true, detail: "" },
      plan: { estimate, shown: "estimate" },
    })
  })

  it("does not keep the estimate of another statement", async () => {
    vi.mocked(query.explain).mockResolvedValue(estimate)
    await explainTab("t1", "conn-1", statement)
    vi.mocked(query.explain).mockResolvedValue(measured)
    await explainTab(
      "t1",
      "conn-1",
      { sql: "select 2", before: "" },
      { analyze: true },
    )

    expect(state().plan).toMatchObject({ estimate: null, measured })
  })

  it("offers to reconnect when the connection was lost", async () => {
    vi.mocked(query.explain).mockRejectedValue(
      new AppError("CONN_REFUSED", "gone"),
    )

    await explainTab("t1", "conn-1", statement, { database: "shop" })

    expect(state()).toMatchObject({
      phase: "failed",
      sessionId: null,
      lost: { hadTx: false, connectionKey: "conn-1", database: "shop" },
    })

    // Explaining again opens a new session, and the old error is gone.
    vi.mocked(query.explain).mockResolvedValue(estimate)
    await explainTab("t1", "conn-1", statement)
    expect(state()).toMatchObject({ phase: "idle", error: null, lost: null })
    expect(query.openSession).toHaveBeenCalledTimes(2)
  })
})
