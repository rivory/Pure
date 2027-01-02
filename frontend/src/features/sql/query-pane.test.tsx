import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppError, clipboard, connections, query } from "@/api"
import { connectionKey } from "@/features/connections/connection-key"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { QueryPane } from "./query-pane"
import { useSessionStore } from "./session-store"
import { useTabsStore } from "./tabs-store"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn() },
  clipboard: { setText: vi.fn() },
  query: {
    openSession: vi.fn(),
    closeSession: vi.fn(),
    run: vi.fn(),
    cancel: vi.fn(),
    getPage: vi.fn(),
    getSortedPage: vi.fn(),
    find: vi.fn(),
    copyResult: vi.fn(),
    newRunId: vi.fn(),
    statements: vi.fn(),
  },
}))

const connection = makeConnection({ uuid: "conn-1" as never })

function column(name: string, typeName: string) {
  return { name, typeOid: 0, typeName }
}

function set(rows: unknown[][], over: Record<string, unknown> = {}) {
  return {
    id: "set-1",
    columns: [column("id", "int4"), column("name", "text")],
    rows,
    rowCount: rows.length,
    truncated: false,
    ...over,
  }
}

function statement(over: Record<string, unknown> = {}) {
  return {
    index: 0,
    start: 0,
    end: 8,
    command: "SELECT",
    rowsAffected: 0,
    durationMs: 14,
    ...over,
  }
}

function ran(statements: unknown[], over: Record<string, unknown> = {}) {
  return {
    statements,
    skipped: 0,
    txStatus: "idle",
    durationMs: 14,
    ...over,
  } as never
}

function renderPane(text: string, selected = connection) {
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
  const user = userEvent.setup()
  renderWithProviders(<QueryPane tabId="t1" selectedConnection={selected} />)
  return user
}

beforeEach(() => {
  vi.resetAllMocks()
  useSessionStore.setState({ runs: {} })
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  let n = 0
  vi.mocked(query.newRunId).mockImplementation(() => `run-${++n}`)
  vi.mocked(query.openSession).mockResolvedValue("session-1")
  vi.mocked(query.cancel).mockResolvedValue()
  // The tests of what is shown run their script whole.
  vi.mocked(query.statements).mockImplementation(async (script) => [
    { sql: script, start: 0, end: new TextEncoder().encode(script).length },
  ])
})

describe("QueryPane", () => {
  it("runs the script on a session and shows the rows", async () => {
    vi.mocked(query.run).mockResolvedValue(
      ran([
        statement({
          set: set([
            [1, "Hana"],
            [2, null],
          ]),
        }),
      ]),
    )
    const user = renderPane("select id, name from t")

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    expect(await screen.findByText("2 rows in 14 ms")).toBeInTheDocument()
    expect(query.run).toHaveBeenCalledWith(
      "session-1",
      "run-1",
      "select id, name from t",
      false,
    )
    expect(screen.getByText("Hana")).toBeInTheDocument()
    expect(screen.getByText("NULL")).toBeInTheDocument()
    expect(screen.getByRole("columnheader", { name: /id/ })).toBeInTheDocument()
    expect(screen.getByText("Auto-commit")).toBeInTheDocument()
  })

  it("cannot run without a connection", () => {
    useTabsStore.setState({
      tabs: [
        {
          kind: "query",
          id: "t1",
          title: "Query 1",
          queryText: "select 1",
          database: "",
        },
      ],
      activeTabId: "t1",
    })
    renderWithProviders(<QueryPane tabId="t1" />)

    expect(screen.getByRole("button", { name: /^Run/ })).toBeDisabled()
    expect(
      screen.getByText("Select a connection to run SQL."),
    ).toBeInTheDocument()
  })

  it("shows Cancel while running, and cancels the run", async () => {
    let finish: (r: never) => void = () => undefined
    vi.mocked(query.run).mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    )
    const user = renderPane("select pg_sleep(30)")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    const cancel = await screen.findByRole("button", { name: /^Cancel/ })
    expect(screen.getByRole("status")).toHaveTextContent(/Running for \d+ s/)
    await user.click(cancel)

    expect(query.cancel).toHaveBeenCalledWith("run-1")
    finish(
      ran([
        statement({
          error: {
            code: "CANCELLED",
            sqlState: "57014",
            message: "canceling",
            position: -1,
          },
          durationMs: 6000,
        }),
      ]),
    )
    expect(await screen.findByText("Cancelled after 6 s")).toBeInTheDocument()
    expect(screen.getByText(/Nothing was changed/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Run again" }),
    ).toBeInTheDocument()
  })

  it("says at once that a query cancelled before the connection is open was not sent", async () => {
    let open: (id: string) => void = () => undefined
    vi.mocked(query.openSession).mockReturnValue(
      new Promise((resolve) => (open = resolve)),
    )
    const user = renderPane("delete from orders where id = 1")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    await user.click(await screen.findByRole("button", { name: /^Cancel/ }))

    expect(
      await screen.findByText(/The query was not sent to the server/),
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^Run ?(⌘|Ctrl)/ })).toBeEnabled()

    await act(async () => open("session-1"))
    expect(query.run).not.toHaveBeenCalled()
  })

  it("shows nothing of the running state when the query answers fast", async () => {
    vi.mocked(query.run).mockResolvedValue(
      ran([statement({ set: set([[1, "Hana"]]) })]),
    )
    const user = renderPane("select 1")

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    expect(await screen.findByText("Hana")).toBeInTheDocument()
    expect(screen.queryByText(/Running for/)).toBeNull()
    expect(screen.queryByRole("button", { name: /^Cancel/ })).toBeNull()
  })

  it("keeps the cancelled card, not an error, while the next run is still fast", async () => {
    const cancelled = ran([
      statement({
        error: {
          code: "CANCELLED",
          sqlState: "57014",
          message: "canceling",
          position: -1,
        },
        durationMs: 6000,
      }),
    ])
    vi.mocked(query.run)
      .mockResolvedValueOnce(cancelled)
      .mockReturnValueOnce(new Promise(() => undefined))
    const user = renderPane("select pg_sleep(30)")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    await screen.findByText("Cancelled after 6 s")
    await user.click(screen.getByRole("button", { name: /^Run\s?(⌘|Ctrl)/ }))

    expect(screen.getByText("Cancelled after 6 s")).toBeInTheDocument()
    expect(screen.queryByText(/Query failed/)).toBeNull()
  })

  it("cancels with the keyboard when the focus is not in the editor", async () => {
    vi.mocked(query.run).mockReturnValue(new Promise(() => undefined))
    const user = renderPane("select pg_sleep(30)")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    await screen.findByRole("button", { name: /^Cancel/ })
    await user.keyboard("{Meta>}.{/Meta}")

    expect(query.cancel).toHaveBeenCalledWith("run-1")
  })

  it("shows where a statement failed, in lines and columns, and what the server said", async () => {
    // "select 'é';\nselect oops": oops starts at byte 20, line 2, column 8.
    const script = "select 'é';\nselect oops"
    const byte = new TextEncoder().encode("select 'é';\nselect ").length
    vi.mocked(query.run).mockResolvedValue(
      ran(
        [
          statement({ index: 0, start: 0, end: 11, set: set([[1, "x"]]) }),
          statement({
            index: 1,
            start: 12,
            end: 23,
            error: {
              code: "INTERNAL",
              sqlState: "42703",
              message: 'column "oops" does not exist',
              hint: 'Perhaps you meant "orders.total".',
              position: byte,
            },
          }),
        ],
        { skipped: 0 },
      ),
    )
    const user = renderPane(script)

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    expect(
      await screen.findByText("Query failed on line 2, column 8"),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/column "oops" does not exist \(42703\)/),
    ).toBeInTheDocument()
    expect(screen.getByText(/HINT:/)).toBeInTheDocument()
    expect(screen.getByText("Stopped at statement 2")).toBeInTheDocument()
    expect(screen.getByText(/1 of 2 statements ran/)).toBeInTheDocument()
  })

  it("lists the statements of a script that all ran", async () => {
    const script = "insert into s values (1); update s set a = 1"
    vi.mocked(query.run).mockResolvedValue(
      ran([
        statement({
          index: 0,
          start: 0,
          end: 24,
          command: "INSERT",
          rowsAffected: 1,
          durationMs: 4,
        }),
        statement({
          index: 1,
          start: 26,
          end: 44,
          command: "UPDATE",
          rowsAffected: 3,
          durationMs: 9,
        }),
      ]),
    )
    const user = renderPane(script)

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    expect(await screen.findByText("1 row inserted")).toBeInTheDocument()
    expect(screen.getByText("3 rows updated")).toBeInTheDocument()
    expect(screen.getByText("insert into s values (1)")).toBeInTheDocument()
    expect(screen.getByText(/2 statements in/)).toBeInTheDocument()
  })

  it("shows the transaction pill, and the failed one", async () => {
    vi.mocked(query.run).mockResolvedValueOnce(
      ran([statement({ command: "BEGIN" })], { txStatus: "in_transaction" }),
    )
    const user = renderPane("begin")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    expect(await screen.findByText(/^Transaction, /)).toBeInTheDocument()

    vi.mocked(query.run).mockResolvedValueOnce(
      ran(
        [
          statement({
            error: {
              code: "INTERNAL",
              sqlState: "22012",
              message: "division by zero",
              position: 7,
            },
          }),
        ],
        { txStatus: "failed" },
      ),
    )
    await user.click(screen.getByRole("button", { name: /^Run/ }))
    expect(
      await screen.findByText("Failed. Roll back to continue."),
    ).toBeInTheDocument()
  })

  it("asks before a bulk change, and runs it when the user confirms", async () => {
    vi.mocked(query.run)
      .mockRejectedValueOnce(
        new AppError("CONFIRM_REQUIRED", "bulk", {
          detail: "Statement 1: DELETE without WHERE affects every row",
        }),
      )
      .mockResolvedValueOnce(
        ran([statement({ command: "DELETE", rowsAffected: 9 })]),
      )
    const user = renderPane("delete from t")

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("This script changes data in bulk")
    expect(dialog).toHaveTextContent(
      "Statement 1: DELETE without WHERE affects every row",
    )
    // The focus starts on Cancel, so a reflex Enter runs nothing.
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus()
    await user.click(within(dialog).getByRole("button", { name: "Run anyway" }))

    await waitFor(() =>
      expect(query.run).toHaveBeenLastCalledWith(
        "session-1",
        "run-2",
        "delete from t",
        true,
      ),
    )
    expect(await screen.findByText(/9 rows deleted/)).toBeInTheDocument()
  })

  it("lets the user back out of a bulk change", async () => {
    vi.mocked(query.run).mockRejectedValue(
      new AppError("CONFIRM_REQUIRED", "bulk", {
        detail: "Statement 1: DROP removes the object for good",
      }),
    )
    const user = renderPane("drop table t")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    const dialog = await screen.findByRole("alertdialog")
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(query.run).toHaveBeenCalledTimes(1)
  })

  it("says so when the connection is lost, and keeps the text", async () => {
    vi.mocked(query.run).mockRejectedValue(
      new AppError("CONN_REFUSED", "terminating connection"),
    )
    const user = renderPane("select 1")

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    expect(await screen.findByText(/^Lost the connection/)).toBeInTheDocument()
    expect(screen.getByText(/Your editor text is kept/)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Reconnect" }),
    ).toBeInTheDocument()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      queryText: "select 1",
    })
  })

  it("shows the messages of a run in their own tab, and leaves Rows selected", async () => {
    vi.mocked(query.run).mockResolvedValue(
      ran([
        statement({
          set: set([[1, "Hana"]]),
          notices: [
            {
              severity: "NOTICE",
              code: "00000",
              message: 'table "tmp" does not exist, skipping',
            },
          ],
        }),
      ]),
    )
    const user = renderPane("drop table if exists tmp; select 1")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    const tab = await screen.findByRole("button", { name: "Messages 1" })
    expect(screen.getByText("Hana")).toBeInTheDocument()

    await user.click(tab)

    expect(
      screen.getByText('table "tmp" does not exist, skipping'),
    ).toBeInTheDocument()
    expect(screen.queryByText("Hana")).toBeNull()
  })

  it("pages through the rows, and numbers them across pages", async () => {
    const first = Array.from({ length: 500 }, (_, i) => [i + 1, `row ${i + 1}`])
    vi.mocked(query.run).mockResolvedValue(
      ran([statement({ set: set(first, { rowCount: 700 }) })]),
    )
    vi.mocked(query.getPage).mockResolvedValue({
      rows: Array.from({ length: 100 }, (_, i) => [i + 601, `row ${i + 601}`]),
      offset: 600,
      total: 700,
    } as never)
    const user = renderPane("select * from t")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    expect(await screen.findByText("1–100 of 700")).toBeInTheDocument()
    expect(screen.getByText("row 100")).toBeInTheDocument()
    expect(screen.queryByText("row 101")).toBeNull()
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled()

    await user.click(screen.getByRole("button", { name: "Next page" }))
    expect(screen.getByText("101–200 of 700")).toBeInTheDocument()
    expect(screen.getByText("row 101")).toBeInTheDocument()
    expect(query.getPage).not.toHaveBeenCalled() // still among the first 500

    await user.selectOptions(screen.getByLabelText("Rows per page"), "250")
    expect(screen.getByText("1–250 of 700")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Next page" }))
    await user.click(screen.getByRole("button", { name: "Next page" }))
    // The third page of 250 starts at row 500: beyond the first 500.
    expect(await screen.findByText("501–700 of 700")).toBeInTheDocument()
    expect(query.getPage).toHaveBeenCalledWith("set-1", 500, 200)
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled()
  })

  it("has no page controls for a short result", async () => {
    vi.mocked(query.run).mockResolvedValue(
      ran([statement({ set: set([[1, "Hana"]]) })]),
    )
    const user = renderPane("select 1")

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    await screen.findByText("Hana")
    expect(screen.queryByLabelText("Rows per page")).toBeNull()
  })

  it("says to run the query again when the rows are gone", async () => {
    const first = Array.from({ length: 500 }, (_, i) => [i + 1, `row ${i + 1}`])
    vi.mocked(query.run).mockResolvedValue(
      ran([statement({ set: set(first, { rowCount: 700 }) })]),
    )
    vi.mocked(query.getPage).mockRejectedValue(
      new AppError("NOT_FOUND", "gone"),
    )
    const user = renderPane("select * from t")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    await user.selectOptions(
      await screen.findByLabelText("Rows per page"),
      "500",
    )
    await user.click(screen.getByRole("button", { name: "Next page" }))

    expect(await screen.findByText(/Run the query again/)).toBeInTheDocument()
  })

  it.each([
    ["rows", /The rest were not loaded/],
    ["memory", /all the memory/],
  ])("says why a result was cut (%s)", async (truncatedBy, body) => {
    vi.mocked(query.run).mockResolvedValue(
      ran([
        statement({
          set: set([[1, "Hana"]], { truncated: true, truncatedBy }),
        }),
      ]),
    )
    const user = renderPane("select * from big")

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    expect(
      await screen.findByText("Showing the first 1 rows"),
    ).toBeInTheDocument()
    expect(screen.getByText(body)).toBeInTheDocument()
  })

  it("names the statements that ran before a cancelled one", async () => {
    vi.mocked(query.run).mockResolvedValue(
      ran([
        statement({ index: 0, command: "INSERT", rowsAffected: 1 }),
        statement({ index: 1, command: "INSERT", rowsAffected: 1 }),
        statement({
          index: 2,
          error: {
            code: "CANCELLED",
            sqlState: "57014",
            message: "canceling",
            position: -1,
          },
          durationMs: 3000,
        }),
      ]),
    )
    const user = renderPane("insert 1; insert 2; select pg_sleep(30)")

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    expect(
      await screen.findByText(/Statements 1 and 2 ran and were committed/),
    ).toBeInTheDocument()
  })

  it("reconnects from the banner, and the banner goes", async () => {
    vi.mocked(query.run).mockRejectedValueOnce(
      new AppError("CONN_REFUSED", "terminating connection"),
    )
    const user = renderPane("select 1")
    await user.click(screen.getByRole("button", { name: /^Run/ }))
    await user.click(await screen.findByRole("button", { name: "Reconnect" }))

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull(),
    )
    expect(query.openSession).toHaveBeenCalledTimes(2)
  })
})

describe("Commit and Rollback", () => {
  const button = (name: string) => screen.queryByRole("button", { name })

  async function runScript(txStatus: string) {
    vi.mocked(query.run).mockResolvedValueOnce(ran([], { txStatus }))
    const user = renderPane("begin")
    await user.click(screen.getByRole("button", { name: /^Run/ }))
    return user
  }

  it("are not there in auto-commit", async () => {
    await runScript("idle")

    expect(await screen.findByText("Auto-commit")).toBeInTheDocument()
    expect(button("Commit")).toBeNull()
    expect(button("Rollback")).toBeNull()
  })

  it("end an open transaction without touching the editor", async () => {
    const user = await runScript("in_transaction")

    await user.click(await screen.findByRole("button", { name: "Commit" }))

    expect(query.run).toHaveBeenLastCalledWith(
      "session-1",
      expect.any(String),
      "COMMIT",
      true,
    )
    expect(await screen.findByText("Auto-commit")).toBeInTheDocument()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      queryText: "begin",
    })
  })

  it("leave only Rollback to a failed transaction", async () => {
    await runScript("failed")

    expect(await screen.findByRole("button", { name: "Commit" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Rollback" })).toBeEnabled()
  })
})

describe("a tab that belongs to a connection", () => {
  const other = makeConnection({ uuid: "conn-2" as never, name: "other" })

  function renderRestored(connectionId: string, connectionGone = false) {
    useTabsStore.setState({
      tabs: [
        {
          kind: "query",
          id: "t1",
          title: "Query 1",
          queryText: "select 1",
          database: "shop",
          connectionId,
          connectionGone,
        },
      ],
      activeTabId: "t1",
    })
    vi.mocked(query.run).mockResolvedValue(ran([]))
    renderWithProviders(<QueryPane tabId="t1" selectedConnection={other} />)
    return userEvent.setup()
  }

  it("runs there, not on the selected one", async () => {
    vi.mocked(connections.list).mockResolvedValue([connection, other])
    const user = renderRestored(connectionKey(connection))
    await waitFor(() => expect(connections.list).toHaveBeenCalled())

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    await waitFor(() =>
      expect(query.openSession).toHaveBeenCalledWith(
        connectionKey(connection),
        "shop",
      ),
    )
  })

  it("says when its connection was deleted, and uses the selected one", async () => {
    vi.mocked(connections.list).mockResolvedValue([other])
    renderRestored("", true)

    expect(
      await screen.findByText(/connection was deleted/),
    ).toBeInTheDocument()
  })
})

describe("what runs", () => {
  const script = "select 1;\nselect 2;"

  function renderScript() {
    vi.mocked(query.run).mockResolvedValue(ran([]))
    vi.mocked(query.statements).mockResolvedValue([
      { sql: "select 1", start: 0, end: 8 },
      { sql: "select 2", start: 10, end: 18 },
    ] as never)
    return renderPane(script)
  }
  const sent = () => vi.mocked(query.run).mock.calls[0]?.[2]

  it("is the statement at the cursor", async () => {
    const user = renderScript()

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    await waitFor(() => expect(sent()).toBe("select 1"))
  })

  const editorBox = () => document.querySelector<HTMLElement>(".cm-content")!

  it("is the statement at the cursor with Mod+Enter (Ctrl here) in the editor", async () => {
    const user = renderScript()
    act(() => editorBox().focus())

    await user.keyboard("{Control>}{Enter}{/Control}")

    await waitFor(() => expect(sent()).toBe("select 1"))
    expect(query.run).toHaveBeenCalledTimes(1)
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ queryText: script })
  })

  it("runs once with Cmd+Enter on the Run button, and from nowhere in particular", async () => {
    const user = renderScript()
    screen.getByRole("button", { name: /^Run/ }).focus()
    await user.keyboard("{Meta>}{Enter}{/Meta}")
    await waitFor(() => expect(query.run).toHaveBeenCalledTimes(1))

    await screen.findByRole("button", { name: /^Run/ })
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    await user.keyboard("{Meta>}{Enter}{/Meta}")
    await waitFor(() => expect(query.run).toHaveBeenCalledTimes(2))
  })

  it("is nothing with Shift+Enter, which adds a line", async () => {
    const user = renderScript()
    act(() => editorBox().focus())

    await user.keyboard("{Shift>}{Enter}{/Shift}")

    expect(query.statements).not.toHaveBeenCalled()
    expect(query.run).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(useTabsStore.getState().tabs[0]).toMatchObject({
        queryText: expect.stringMatching(/\n.*\n/s) as string,
      }),
    )
  })

  it("is everything with Cmd+Shift+Enter", async () => {
    const user = renderScript()
    screen.getByRole("button", { name: /^Run/ }).focus()

    await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}")

    await waitFor(() => expect(sent()).toBe(script))
  })
})

describe("an error in the editor", () => {
  const script = "select 1,\n  nope"

  async function fail() {
    vi.mocked(query.run).mockResolvedValue(
      ran([
        statement({
          error: {
            code: "DB",
            sqlState: "42703",
            message: 'column "nope" does not exist',
            position: 12,
          },
        }),
      ]),
    )
    const user = renderPane(script)
    await user.click(screen.getByRole("button", { name: /^Run/ }))
    await screen.findByRole("button", { name: "Go to line 2" })
    return user
  }
  const underlined = () =>
    document.querySelector(".cm-lintRange-error")?.textContent

  it("is underlined, and Go to line puts the focus there", async () => {
    const user = await fail()

    expect(underlined()).toBe("nope")
    await user.click(screen.getByRole("button", { name: "Go to line 2" }))
    expect(document.querySelector(".cm-content")).toHaveFocus()
  })
})

describe("Format", () => {
  const editorText = () =>
    [...document.querySelectorAll(".cm-line")]
      .map((line) => line.textContent)
      .join("\n")

  it("rewrites the editor, and says when there is nothing to do", async () => {
    const user = renderPane("select 1 from t")

    await user.click(screen.getByRole("button", { name: "Format" }))

    await waitFor(() => expect(editorText()).toBe("SELECT\n  1\nFROM\n  t"))
    await waitFor(() =>
      expect(useTabsStore.getState().tabs[0]).toMatchObject({
        queryText: "SELECT\n  1\nFROM\n  t",
      }),
    )
    expect(query.run).not.toHaveBeenCalled()
  })
})

describe("a value too long for its cell", () => {
  it("is shown whole, with the column and the row", async () => {
    vi.mocked(query.run).mockResolvedValue(
      ran([
        statement({
          set: {
            ...set([['{"plan":"pro"}']]),
            columns: [column("props", "jsonb")],
          },
        }),
      ]),
    )
    const user = renderPane("select props from events")
    await user.click(screen.getByRole("button", { name: /^Run/ }))

    await user.click(
      await screen.findByRole("button", { name: "Expand props, row 1" }),
    )

    const dialog = screen.getByRole("dialog", { name: "props, row 1" })
    expect(dialog).toHaveTextContent('"plan": "pro"')
  })
})

describe("the right-click menu of a result", () => {
  async function openMenu(on: string) {
    vi.mocked(query.run).mockResolvedValue(
      ran([statement({ set: set([["ann", null]]) })]),
    )
    const user = renderPane("select name, note from users")
    await user.click(screen.getByRole("button", { name: /^Run/ }))
    await user.pointer({
      keys: "[MouseRight]",
      target: await screen.findByRole("cell", { name: on }),
    })
    return user
  }

  it("copies the value of the cell", async () => {
    const user = await openMenu("ann")

    await user.click(screen.getByRole("menuitem", { name: "Copy value" }))

    expect(await navigator.clipboard.readText()).toBe("ann")
  })

  it("copies the row with tabs between the values", async () => {
    const user = await openMenu("ann")

    await user.click(screen.getByRole("menuitem", { name: "Copy row" }))

    expect(await navigator.clipboard.readText()).toBe("ann\tNULL")
  })
})

describe("the width of a result column", () => {
  async function run() {
    vi.mocked(query.run).mockResolvedValue(
      ran([statement({ set: set([["1", "ann"]]) })]),
    )
    const user = renderPane("select id, name from users")
    await user.click(screen.getByRole("button", { name: /^Run/ }))
    return user
  }
  const box = () =>
    screen
      .getByRole("cell", { name: "ann" })
      .querySelector<HTMLElement>("[data-column-box]")

  it("follows a drag of the edge, and fits on a double click", async () => {
    const user = await run()
    const edge = await screen.findByRole("separator", {
      name: "Resize column name",
    })

    fireEvent.pointerDown(edge, { button: 0, clientX: 100 })
    fireEvent.pointerMove(window, { clientX: 300 })
    fireEvent.pointerUp(window)
    fireEvent.pointerMove(window, { clientX: 500 })

    // jsdom measures nothing, so the drag starts from 0.
    expect(box()).toHaveStyle({ width: "200px" })

    await user.dblClick(edge)

    expect(box()?.style.width).toBe("")
    expect(box()).toHaveClass("w-max")
  })

  it("is kept when the query is run again", async () => {
    const user = await run()
    const edge = await screen.findByRole("separator", {
      name: "Resize column name",
    })

    edge.focus()
    await user.keyboard("{ArrowRight}")
    await user.click(screen.getByRole("button", { name: /^Run/ }))

    await waitFor(() => expect(box()).toHaveStyle({ width: "40px" }))
  })
})

describe("sorting a result", () => {
  it("goes ascending, descending and back without running the query again", async () => {
    vi.mocked(query.run).mockResolvedValue(
      ran([
        statement({
          set: set([
            ["1", "bob"],
            ["2", "ann"],
          ]),
        }),
      ]),
    )
    vi.mocked(query.getSortedPage).mockImplementation(
      async (_id, _offset, _limit, _column, desc) => ({
        rows: desc
          ? [
              ["1", "bob"],
              ["2", "ann"],
            ]
          : [
              ["2", "ann"],
              ["1", "bob"],
            ],
        offset: 0,
        total: 2,
        rowIds: desc ? [0, 1] : [1, 0],
      }),
    )
    const notice = vi.spyOn(toast, "custom")
    const user = renderPane("select id, name from users")
    await user.click(screen.getByRole("button", { name: /^Run/ }))
    const header = await screen.findByRole("columnheader", { name: /^name/ })
    const sortButton = () => within(header).getByRole("button")
    const first = () => screen.getAllByRole("row")[1]

    await user.click(sortButton())
    await waitFor(() => expect(first()).toHaveTextContent("ann"))
    expect(query.getSortedPage).toHaveBeenLastCalledWith(
      "set-1",
      0,
      2,
      1,
      false,
    )
    expect(header).toHaveAttribute("aria-sort", "ascending")

    // Told once that the query is not what sorts.
    expect(notice).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ position: "top-right" }),
    )

    await user.click(sortButton())
    await waitFor(() => expect(first()).toHaveTextContent("bob"))
    expect(header).toHaveAttribute("aria-sort", "descending")

    await user.click(sortButton())
    expect(header).not.toHaveAttribute("aria-sort")
    expect(query.getSortedPage).toHaveBeenCalledTimes(2)
    expect(query.run).toHaveBeenCalledTimes(1)
  })
})

describe("find in a result", () => {
  async function search(matches: { row: number; column: number }[]) {
    vi.mocked(query.run).mockResolvedValue(
      ran([
        statement({
          set: set([
            ["1", "ann"],
            ["2", "anna"],
          ]),
        }),
      ]),
    )
    vi.mocked(query.find).mockResolvedValue({
      matches,
      more: false,
    } as unknown as Awaited<ReturnType<typeof query.find>>)
    const user = renderPane("select id, name from users")
    await user.click(screen.getByRole("button", { name: /^Run/ }))
    const box = await screen.findByRole("textbox", { name: "Find in results" })
    await user.type(box, "ann")
    return { user, box }
  }
  const cell = (name: string) => screen.getByRole("cell", { name })

  it("counts the matches and steps through them, round the end", async () => {
    const { user } = await search([
      { row: 0, column: 1 },
      { row: 1, column: 1 },
    ])

    await screen.findByText("1 of 2")
    expect(query.find).toHaveBeenLastCalledWith("set-1", "ann", -1, false)
    expect(cell("ann")).toHaveAttribute("data-found", "current")
    expect(cell("anna")).toHaveAttribute("data-found", "match")

    await user.keyboard("{Enter}")
    expect(screen.getByText("2 of 2")).toBeInTheDocument()
    expect(cell("anna")).toHaveAttribute("data-found", "current")

    await user.keyboard("{Enter}")
    expect(screen.getByText("1 of 2")).toBeInTheDocument()

    await user.keyboard("{Shift>}{Enter}{/Shift}")
    expect(screen.getByText("2 of 2")).toBeInTheDocument()
    expect(query.run).toHaveBeenCalledTimes(1)

    await user.keyboard("{Escape}")
    expect(cell("ann")).not.toHaveAttribute("data-found")
  })

  it("says when nothing matches", async () => {
    await search([])

    expect(await screen.findByText("No matches")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Next match" })).toBeNull()
  })
})

describe("copying a whole result", () => {
  it("asks the backend for every row and puts the text on the clipboard", async () => {
    vi.mocked(query.run).mockResolvedValue(
      ran([statement({ set: set([["1", "ann"]]) })]),
    )
    vi.mocked(query.copyResult).mockResolvedValue({
      text: "id,name\n1,ann\n",
      rows: 1,
      cut: 0,
    })
    const user = renderPane("select id, name from users")
    await user.click(screen.getByRole("button", { name: /^Run/ }))

    await user.click(await screen.findByRole("button", { name: "Copy" }))
    await user.click(screen.getByRole("menuitem", { name: "CSV" }))

    await waitFor(() =>
      expect(clipboard.setText).toHaveBeenCalledWith("id,name\n1,ann\n"),
    )
    expect(query.copyResult).toHaveBeenCalledWith(
      "set-1",
      "csv",
      "",
      -1,
      false,
      [],
    )
  })
})

describe("selecting rows of a result", () => {
  async function run() {
    vi.mocked(query.run).mockResolvedValue(
      ran([
        statement({
          set: set([
            ["1", "ann"],
            ["2", "bob"],
            ["3", "carl"],
            ["4", "dee"],
          ]),
        }),
      ]),
    )
    vi.mocked(query.copyResult).mockResolvedValue({
      text: "copied",
      rows: 3,
      cut: 0,
    })
    const user = renderPane("select id, name from users")
    await user.click(screen.getByRole("button", { name: /^Run/ }))
    await screen.findByRole("cell", { name: "ann" })
    return user
  }
  const cell = (name: string) => screen.getByRole("cell", { name })
  const count = () =>
    screen
      .getAllByRole("row", { hidden: true })
      .filter((r) => r.getAttribute("aria-selected") === "true").length

  it("takes a range with Shift and single rows with Cmd", async () => {
    const user = await run()

    await user.click(cell("ann"))
    await user.keyboard("{Shift>}")
    await user.click(cell("carl"))
    await user.keyboard("{/Shift}")
    expect(count()).toBe(3)
    expect(screen.getByText(/3 selected/)).toBeInTheDocument()

    await user.keyboard("{Meta>}")
    await user.click(cell("bob"))
    await user.click(cell("dee"))
    await user.keyboard("{/Meta}")
    expect(count()).toBe(3)

    await user.keyboard("{Meta>}a{/Meta}")
    expect(count()).toBe(4)
    await user.keyboard("{Escape}")
    expect(count()).toBe(0)
  })

  it("copies the selection, or the whole result", async () => {
    const user = await run()
    await user.click(cell("ann"))
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}")

    await user.click(screen.getByRole("button", { name: "Copy" }))
    const group = screen.getByRole("group", { name: "Selection (2 rows)" })
    await user.click(within(group).getByRole("menuitem", { name: "CSV" }))

    await waitFor(() =>
      expect(query.copyResult).toHaveBeenLastCalledWith(
        "set-1",
        "csv",
        "",
        -1,
        false,
        [{ from: 0, to: 1 }],
      ),
    )

    await user.click(cell("ann"))
    await user.keyboard("{Meta>}c{/Meta}")
    await waitFor(() =>
      expect(query.copyResult).toHaveBeenLastCalledWith(
        "set-1",
        "tsv",
        "",
        -1,
        false,
        [{ from: 0, to: 0 }],
      ),
    )
  })

  it("keeps the selection on a right click inside it", async () => {
    const user = await run()
    await user.click(cell("ann"))
    await user.keyboard("{Shift>}")
    await user.click(cell("bob"))
    await user.keyboard("{/Shift}")

    await user.pointer({ keys: "[MouseRight]", target: cell("bob") })
    expect(count()).toBe(2)
    expect(
      screen.getByRole("menuitem", { name: "Copy 2 rows as CSV" }),
    ).toBeInTheDocument()
    await user.keyboard("{Escape}")

    await user.pointer({ keys: "[MouseRight]", target: cell("dee") })
    expect(count()).toBe(1)

    await user.click(screen.getByRole("menuitem", { name: "Copy row as SQL" }))
    await waitFor(() =>
      expect(query.copyResult).toHaveBeenLastCalledWith(
        "set-1",
        "insert",
        "",
        -1,
        false,
        [{ from: 3, to: 3 }],
      ),
    )
  })
})

describe("the Begin button", () => {
  it("opens a transaction, and counts what runs in it", async () => {
    const tx = (statements: number) =>
      ran([statement()], {
        txStatus: "in_transaction",
        txStatements: statements,
        txStartedAt: Date.now(),
      })
    vi.mocked(query.run).mockResolvedValueOnce(tx(0))
    const user = renderPane("select 1")

    await user.click(screen.getByRole("button", { name: "Begin" }))

    expect(
      await screen.findByText("Transaction, no statements yet"),
    ).toBeInTheDocument()
    expect(query.run).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      "BEGIN",
      true,
    )
    expect(screen.queryByRole("button", { name: "Begin" })).toBeNull()

    vi.mocked(query.run).mockResolvedValueOnce(tx(2))
    await user.click(screen.getByRole("button", { name: /^Run/ }))

    expect(
      await screen.findByText("Transaction, 2 statements, 0s"),
    ).toBeInTheDocument()
  })
})

describe("the statements of a transaction", () => {
  it("add up from run to run, and go with the transaction", async () => {
    const inTx = (over: Record<string, unknown>) =>
      ran([statement({ command: "INSERT", rowsAffected: 1, ...over })], {
        txStatus: "in_transaction",
        txStartedAt: Date.now(),
        txStatements: 1,
      })
    vi.mocked(query.run)
      .mockResolvedValueOnce(inTx({ command: "BEGIN", txBegan: true }))
      .mockResolvedValue(inTx({}))
    const user = renderPane("insert 1")
    const log = () =>
      screen.queryByRole("region", { name: "Statements of the transaction" })
    const runIt = () => user.click(screen.getByRole("button", { name: /^Run/ }))

    await user.click(screen.getByRole("button", { name: "Begin" }))
    expect(log()).toBeNull()
    await runIt()
    await runIt()

    await waitFor(() =>
      expect(within(log()!).getAllByRole("row")).toHaveLength(3),
    )
    expect(log()).toHaveTextContent("1 row inserted")
    // With no rows to show under it, it has the whole area to itself.
    expect(log()).toHaveClass("flex-1")
    expect(screen.queryByText(/^1 row inserted · /)).toBeNull()

    vi.mocked(query.run).mockResolvedValueOnce(
      ran([statement({ command: "COMMIT" })], {
        txStartedAt: 0,
        txStatements: 0,
      }),
    )
    await user.click(screen.getByRole("button", { name: "Commit" }))

    await waitFor(() => expect(log()).toBeNull())
  })
})
describe("a production connection", () => {
  it("is named when it asks", async () => {
    vi.mocked(query.run).mockRejectedValueOnce(
      new AppError("CONFIRM_PRODUCTION", "writes", {
        detail: "Statement 1: is not a read",
      }),
    )
    const user = renderPane("insert into t values (1)")

    await user.click(screen.getByRole("button", { name: /^Run/ }))

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "This writes to a production database",
    )
  })
})
