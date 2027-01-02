import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppError, query } from "@/api"
import { toastError } from "@/shared/toast"
import {
  beginTx,
  cancelTab,
  closeTabSession,
  endTx,
  explainTab,
  setPageSize,
  showPage,
  reconnect,
  runTab,
} from "./run-controller"
import { useSessionStore } from "./session-store"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  query: {
    openSession: vi.fn(),
    closeSession: vi.fn(),
    run: vi.fn(),
    explain: vi.fn(),
    cancel: vi.fn(),
    getPage: vi.fn(),
    getSortedPage: vi.fn(),
    find: vi.fn(),
    newRunId: vi.fn(),
  },
}))

vi.mock("@/shared/toast", () => ({
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
}))

const emptyResult = {
  statements: [],
  skipped: 0,
  txStatus: "idle",
  durationMs: 1,
}

function result(over: Record<string, unknown> = {}) {
  return { ...emptyResult, ...over } as never
}

const state = (tab = "t1") => useSessionStore.getState().runs[tab]

let runCount = 0
beforeEach(() => {
  vi.resetAllMocks()
  useSessionStore.setState({ runs: {} })
  runCount = 0
  vi.mocked(query.newRunId).mockImplementation(() => `run-${++runCount}`)
  vi.mocked(query.openSession).mockResolvedValue("session-1")
  vi.mocked(query.run).mockResolvedValue(result())
  vi.mocked(query.closeSession).mockResolvedValue()
  vi.mocked(query.cancel).mockResolvedValue()
})

describe("runTab", () => {
  it("opens the session on the first run and reuses it on the second", async () => {
    await runTab("t1", "conn-1", "select 1")
    await runTab("t1", "conn-1", "select 2")

    expect(query.openSession).toHaveBeenCalledTimes(1)
    expect(query.openSession).toHaveBeenCalledWith("conn-1", "")
    expect(query.run).toHaveBeenCalledTimes(2)
    expect(query.run).toHaveBeenLastCalledWith(
      "session-1",
      "run-2",
      "select 2",
      false,
    )
    expect(state()).toMatchObject({
      sessionId: "session-1",
      connectionKey: "conn-1",
      phase: "done",
      runId: null,
    })
  })

  it("keeps the connection of the session when another one is selected", async () => {
    await runTab("t1", "conn-1", "select 1")
    await runTab("t1", "conn-2", "select 1")

    expect(query.openSession).toHaveBeenCalledTimes(1)
    expect(state().connectionKey).toBe("conn-1")
  })

  it("does not start a second run while one is going", async () => {
    let finish: (r: never) => void = () => undefined
    vi.mocked(query.run).mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    )

    const first = runTab("t1", "conn-1", "select pg_sleep(5)")
    await vi.waitFor(() => expect(query.run).toHaveBeenCalled())
    expect(state().phase).toBe("running")
    await runTab("t1", "conn-1", "select 2")
    finish(result())
    await first

    expect(query.run).toHaveBeenCalledTimes(1)
  })

  it("shares one session between two runs started at once", async () => {
    let open: (id: string) => void = () => undefined
    vi.mocked(query.openSession).mockReturnValue(
      new Promise((resolve) => (open = resolve)),
    )

    const a = runTab("t1", "conn-1", "select 1")
    const b = runTab("t2", "conn-1", "select 1")
    const c = runTab("t1", "conn-1", "select 1") // the same tab: ignored, running
    open("session-1")
    await Promise.all([a, b, c])

    // One session per tab, not per run.
    expect(query.openSession).toHaveBeenCalledTimes(2)
  })

  it("ignores an empty script", async () => {
    await runTab("t1", "conn-1", "  \n ")

    expect(query.run).not.toHaveBeenCalled()
  })

  it("keeps the transaction state of the result", async () => {
    vi.mocked(query.run).mockResolvedValue(
      result({ txStatus: "in_transaction" }),
    )

    await runTab("t1", "conn-1", "begin")

    expect(state().txStatus).toBe("in_transaction")
  })

  it("asks for a confirmation, and runs the same script again when confirmed", async () => {
    vi.mocked(query.run).mockRejectedValueOnce(
      new AppError("CONFIRM_REQUIRED", "bulk", {
        detail: "Statement 1: DELETE without WHERE affects every row",
      }),
    )

    await runTab("t1", "conn-1", "delete from t")

    expect(state()).toMatchObject({
      phase: "idle",
      needsConfirm: {
        sql: "delete from t",
        detail: "Statement 1: DELETE without WHERE affects every row",
      },
    })

    await runTab("t1", "conn-1", "delete from t", true)
    expect(query.run).toHaveBeenLastCalledWith(
      "session-1",
      "run-2",
      "delete from t",
      true,
    )
    expect(state()).toMatchObject({ phase: "done", needsConfirm: null })
  })

  it("shows a cancelled run as cancelled", async () => {
    vi.mocked(query.run).mockResolvedValue(
      result({
        statements: [
          { index: 0, error: { code: "CANCELLED" }, durationMs: 6000 },
        ],
      }),
    )

    await runTab("t1", "conn-1", "select pg_sleep(30)")

    expect(state().phase).toBe("cancelled")
  })

  it("keeps the session after a refusal of the script", async () => {
    vi.mocked(query.run).mockRejectedValue(
      new AppError("VALIDATION", "no COPY"),
    )

    await runTab("t1", "conn-1", "copy x from stdin")

    expect(state()).toMatchObject({ phase: "failed", sessionId: "session-1" })
    expect(state().error?.code).toBe("VALIDATION")
  })

  it("drops the session when the connection is lost, and opens a new one next time", async () => {
    vi.mocked(query.run).mockRejectedValueOnce(
      new AppError("CONN_REFUSED", "gone"),
    )
    await runTab("t1", "conn-1", "begin")

    expect(state()).toMatchObject({
      phase: "failed",
      sessionId: null,
      connectionKey: null,
      txStatus: "idle",
    })

    vi.mocked(query.openSession).mockResolvedValue("session-2")
    await runTab("t1", "conn-1", "select 1")
    expect(query.run).toHaveBeenLastCalledWith(
      "session-2",
      "run-2",
      "select 1",
      false,
    )
  })

  it("fails a run when the session cannot be opened", async () => {
    vi.mocked(query.openSession).mockRejectedValue(
      new AppError("AUTH_FAILED", "password"),
    )

    await runTab("t1", "conn-1", "select 1")

    expect(state()).toMatchObject({ phase: "failed", sessionId: null })
    expect(query.run).not.toHaveBeenCalled()
  })
})

describe("cancelTab", () => {
  it("cancels the run by its id", async () => {
    useSessionStore.getState().patch("t1", { runId: "run-9", phase: "running" })

    await cancelTab("t1")

    expect(query.cancel).toHaveBeenCalledWith("run-9")
  })

  it("does nothing when nothing runs, and ignores a run that just ended", async () => {
    await cancelTab("t1")
    expect(query.cancel).not.toHaveBeenCalled()

    useSessionStore.getState().patch("t1", { runId: "run-9" })
    vi.mocked(query.cancel).mockRejectedValue(
      new AppError("NOT_FOUND", "job not found"),
    )
    await expect(cancelTab("t1")).resolves.toBeUndefined()
    expect(toastError).not.toHaveBeenCalled()
  })

  it("says so when the run could not be cancelled, unless it is over", async () => {
    const error = new AppError("INTERNAL", "no answer")
    vi.mocked(query.cancel).mockRejectedValue(error)
    useSessionStore.getState().patch("t1", { runId: "run-9", phase: "running" })

    await expect(cancelTab("t1")).resolves.toBeUndefined()
    expect(toastError).toHaveBeenCalledExactlyOnceWith(error)
    expect(state().phase).toBe("running")

    const late = cancelTab("t1")
    useSessionStore.getState().patch("t1", { runId: null, phase: "done" })
    await late
    expect(toastError).toHaveBeenCalledTimes(1)
  })
})

// Opening a session can take many seconds: a slow network, an SSH server.
describe("while the session is being opened", () => {
  // The calls to openSession, to answer by hand.
  let opens: { ok: (id: string) => void; fail: (e: AppError) => void }[]
  beforeEach(() => {
    opens = []
    vi.mocked(query.openSession).mockImplementation(
      () =>
        new Promise((ok, fail) => {
          opens.push({ ok, fail })
        }),
    )
  })

  it("a cancelled run is never sent, says so at once, and the session is kept", async () => {
    const run = runTab("t1", "conn-1", "delete from t where id = 1")
    await cancelTab("t1")

    expect(state()).toMatchObject({ phase: "cancelled", runId: null })
    expect(query.cancel).not.toHaveBeenCalled()

    opens[0].ok("session-1")
    await run

    expect(query.run).not.toHaveBeenCalled()
    expect(query.closeSession).not.toHaveBeenCalled()
    expect(state()).toMatchObject({
      phase: "cancelled",
      sessionId: "session-1",
      connectionKey: "conn-1",
    })
  })

  it("a run started again after a cancel is the only one sent", async () => {
    const first = runTab("t1", "conn-1", "delete from a")
    await cancelTab("t1")
    const second = runTab("t1", "conn-1", "select 2")
    expect(state().phase).toBe("running")
    opens[0].ok("session-1")
    await Promise.all([first, second])

    expect(query.openSession).toHaveBeenCalledTimes(1)
    expect(query.run).toHaveBeenCalledTimes(1)
    expect(query.run).toHaveBeenCalledWith(
      "session-1",
      "run-2",
      "select 2",
      false,
    )
    expect(state()).toMatchObject({ phase: "done", sql: "select 2" })
  })

  it("a run on another connection does not use the one that was being opened", async () => {
    const first = runTab("t1", "conn-1", "select 1")
    await cancelTab("t1")
    const second = runTab("t1", "conn-2", "select 2")
    opens[1].ok("session-2")
    await second
    opens[0].ok("session-1")
    await first

    expect(query.run).toHaveBeenCalledTimes(1)
    expect(vi.mocked(query.run).mock.calls[0][0]).toBe("session-2")
    expect(query.closeSession).toHaveBeenCalledWith("session-1")
    expect(state()).toMatchObject({
      sessionId: "session-2",
      connectionKey: "conn-2",
    })
  })

  it("a tab that was closed runs nothing, and its session is closed", async () => {
    const run = runTab("t1", "conn-1", "delete from t")
    await closeTabSession("t1")
    opens[0].ok("session-1")
    await run

    expect(query.run).not.toHaveBeenCalled()
    expect(query.closeSession).toHaveBeenCalledWith("session-1")
    expect(state()).toBeUndefined()
  })

  it("a connection that fails after a cancel or a close changes nothing", async () => {
    const cancelled = runTab("t1", "conn-1", "select 1")
    await cancelTab("t1")
    const closed = runTab("t2", "conn-1", "select 1")
    await closeTabSession("t2")
    opens[0].fail(new AppError("CONN_REFUSED", "no answer"))
    opens[1].fail(new AppError("CONN_REFUSED", "no answer"))
    await Promise.all([cancelled, closed])

    expect(state()).toMatchObject({
      phase: "cancelled",
      error: null,
      lost: null,
    })
    expect(state("t2")).toBeUndefined()
  })

  it("a cancelled explain is not sent, and the plan says it was cancelled", async () => {
    const explain = explainTab(
      "t1",
      "conn-1",
      { sql: "delete from t", before: "" },
      { analyze: true },
    )
    await cancelTab("t1")
    expect(state()).toMatchObject({
      phase: "idle",
      runId: null,
      plan: { sql: "delete from t", error: { code: "CANCELLED" } },
    })
    opens[0].ok("session-1")
    await explain

    expect(query.explain).not.toHaveBeenCalled()
    expect(state().sessionId).toBe("session-1")
  })

  it("no transaction begins after a cancel or a close", async () => {
    const cancelled = beginTx("t1", "conn-1")
    await cancelTab("t1")
    expect(state()).toMatchObject({ txAction: null, runId: null })
    const closed = beginTx("t2", "conn-1")
    await closeTabSession("t2")
    opens[0].ok("session-1")
    opens[1].ok("session-2")
    await Promise.all([cancelled, closed])

    expect(query.run).not.toHaveBeenCalled()
    expect(state()).toMatchObject({ txStatus: "idle", sessionId: "session-1" })
    expect(query.closeSession).toHaveBeenCalledWith("session-2")
    expect(state("t2")).toBeUndefined()
  })

  it("a reconnect leaves alone a tab that was closed, or that runs", async () => {
    const lost = { hadTx: false, connectionKey: "conn-1", database: "" }
    const { patch } = useSessionStore.getState()
    patch("t1", { lost, phase: "failed" })
    patch("t2", { lost, phase: "failed" })
    vi.mocked(query.run).mockReturnValue(new Promise(() => undefined))

    const closed = reconnect("t1")
    await closeTabSession("t1")
    const running = reconnect("t2")
    void runTab("t2", "conn-1", "select pg_sleep(60)")
    opens[0].ok("session-1")
    opens[1].ok("session-2")
    await Promise.all([closed, running])

    expect(state()).toBeUndefined()
    expect(query.closeSession).toHaveBeenCalledWith("session-1")
    expect(state("t2")).toMatchObject({
      phase: "running",
      reconnecting: false,
    })
  })
})

describe("closeTabSession", () => {
  it("does not wait for a slow cancel, and the run that ends later does not bring the tab back", async () => {
    let finish: (r: never) => void = () => undefined
    vi.mocked(query.run).mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    )
    vi.mocked(query.cancel).mockReturnValue(new Promise(() => undefined))
    const run = runTab("t1", "conn-1", "select pg_sleep(60)")
    await vi.waitFor(() => expect(query.run).toHaveBeenCalled())

    await closeTabSession("t1")
    expect(query.closeSession).toHaveBeenCalledWith("session-1")
    finish(result())
    await run

    expect(state()).toBeUndefined()
  })

  it("cancels the run, closes the session and forgets the tab", async () => {
    useSessionStore
      .getState()
      .patch("t1", { sessionId: "session-1", runId: "run-3", phase: "running" })

    await closeTabSession("t1")

    expect(query.cancel).toHaveBeenCalledWith("run-3")
    expect(query.closeSession).toHaveBeenCalledWith("session-1")
    expect(state()).toBeUndefined()
  })

  it("forgets a tab that never opened a session", async () => {
    useSessionStore.getState().patch("t1", { phase: "done" })

    await closeTabSession("t1")

    expect(query.closeSession).not.toHaveBeenCalled()
    expect(state()).toBeUndefined()
  })
})

describe("lost connection", () => {
  it("remembers whether a transaction was open, and reconnects once", async () => {
    vi.mocked(query.run).mockResolvedValueOnce(
      result({ txStatus: "in_transaction" }),
    )
    await runTab("t1", "conn-1", "begin")
    vi.mocked(query.run).mockRejectedValueOnce(
      new AppError("CONN_REFUSED", "gone"),
    )
    await runTab("t1", "conn-1", "select 1")

    expect(state().lost).toEqual({
      hadTx: true,
      connectionKey: "conn-1",
      database: "",
    })

    vi.mocked(query.openSession).mockResolvedValue("session-2")
    await reconnect("t1")

    expect(state()).toMatchObject({
      lost: null,
      reconnecting: false,
      sessionId: "session-2",
    })
    expect(query.run).toHaveBeenCalledTimes(2)
  })

  it("stays lost when the reconnect fails", async () => {
    vi.mocked(query.run).mockRejectedValueOnce(
      new AppError("CONN_REFUSED", "gone"),
    )
    await runTab("t1", "conn-1", "select 1")
    vi.mocked(query.openSession).mockRejectedValue(
      new AppError("CONN_REFUSED", "still down"),
    )

    await reconnect("t1")

    expect(state()).toMatchObject({ reconnecting: false })
    expect(state().lost).not.toBeNull()
    expect(state().error?.message).toBe("still down")
  })
})

describe("confirm", () => {
  it("keeps what the tab showed before while the dialog asks", async () => {
    vi.mocked(query.run).mockResolvedValueOnce(
      result({ statements: [{ index: 0 }] }),
    )
    await runTab("t1", "conn-1", "select 1")
    vi.mocked(query.run).mockRejectedValueOnce(
      new AppError("CONFIRM_REQUIRED", "bulk", { detail: "Statement 1: x" }),
    )

    await runTab("t1", "conn-1", "delete from t")

    expect(state()).toMatchObject({ phase: "done", sql: "select 1" })
    expect(state().result).not.toBeNull()
  })
})

describe("pages", () => {
  const set = { id: "set-1", rowCount: 1200, rows: { length: 500 } }

  async function ranWithSet() {
    vi.mocked(query.run).mockResolvedValue(
      result({
        statements: [
          { index: 0, set: { id: "set-1", rows: [[1]], rowCount: 1200 } },
        ],
      }),
    )
    await runTab("t1", "conn-1", "select")
  }

  it("does not ask the server for a page inside the first rows", async () => {
    await ranWithSet()

    await showPage("t1", set, 3) // rows 300 to 399 of 100

    expect(query.getPage).not.toHaveBeenCalled()
    expect(state().pageIndex["set-1"]).toBe(3)
  })

  it("asks for a page beyond the first rows, and only once at a time", async () => {
    await ranWithSet()
    let answer: (p: never) => void = () => undefined
    vi.mocked(query.getPage).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    )

    const first = showPage("t1", set, 6) // rows 600 to 699
    void showPage("t1", set, 6)
    answer({ rows: [[601]], offset: 600, total: 1200 } as never)
    await first

    expect(query.getPage).toHaveBeenCalledTimes(1)
    expect(query.getPage).toHaveBeenCalledWith("set-1", 600, 100)
    expect(state().pages["set-1"]).toMatchObject({
      start: 600,
      rows: [[601]],
      loading: false,
    })
  })

  it("asks for a shorter last page", async () => {
    await ranWithSet()
    vi.mocked(query.getPage).mockResolvedValue({
      rows: [],
      offset: 1100,
      total: 1200,
    } as never)

    await showPage("t1", set, 11) // rows 1100 to 1199, the last page

    setPageSize("t1", 250)
    await showPage("t1", set, 4) // rows 1000 to 1199: 200 rows

    expect(query.getPage).toHaveBeenLastCalledWith("set-1", 1000, 200)
  })

  it("marks the rows as gone on NOT_FOUND", async () => {
    await ranWithSet()
    vi.mocked(query.getPage).mockRejectedValue(
      new AppError("NOT_FOUND", "gone"),
    )

    await showPage("t1", set, 6)

    expect(state().pages["set-1"]).toMatchObject({
      evicted: true,
      loading: false,
    })
  })

  it("drops an answer that arrives after another run or another page", async () => {
    await ranWithSet()
    let answer: (p: never) => void = () => undefined
    vi.mocked(query.getPage).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    )
    const pending = showPage("t1", set, 6)

    await showPage("t1", set, 0) // back to the first rows
    answer({ rows: [[601]], offset: 600, total: 1200 } as never)
    await pending

    expect(state().pages["set-1"]?.rows ?? []).toEqual([])
  })

  it("goes back to the first page when the size changes, and keeps the size for the next run", async () => {
    await ranWithSet()
    await showPage("t1", set, 3)

    setPageSize("t1", 25)
    expect(state()).toMatchObject({ pageSize: 25, pageIndex: {}, pages: {} })

    await ranWithSet()
    expect(state().pageSize).toBe(25)
  })
})

describe("endTx", () => {
  const kept = { statements: [], skipped: 0, txStatus: "in_transaction" }

  async function open() {
    vi.mocked(query.run).mockResolvedValueOnce(result(kept))
    await runTab("t1", "conn-1", "begin; select 1")
  }

  it("commits on the tab's session and keeps the result on screen", async () => {
    await open()
    const before = state().result
    vi.mocked(query.run).mockResolvedValueOnce(result({ schemaChanged: true }))

    await endTx("t1", "commit")

    expect(query.run).toHaveBeenLastCalledWith(
      "session-1",
      "run-2",
      "COMMIT",
      true,
    )
    expect(state()).toMatchObject({
      txStatus: "idle",
      txAction: null,
      txError: null,
      ddlCommits: 1,
      sql: "begin; select 1",
      phase: "done",
    })
    expect(state().result).toBe(before)
  })

  it("says why a commit failed", async () => {
    await open()
    vi.mocked(query.run).mockResolvedValueOnce(
      result({
        statements: [{ error: { code: "DB", message: "violates a key" } }],
      }),
    )

    await endTx("t1", "commit")

    expect(state()).toMatchObject({
      txStatus: "idle",
      txError: "violates a key",
      ddlCommits: 0,
    })
  })

  it("runs once when pressed twice, and blocks Run meanwhile", async () => {
    await open()
    let answer: (value: never) => void = () => {}
    vi.mocked(query.run).mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    )

    const first = endTx("t1", "rollback")
    await endTx("t1", "rollback")
    await runTab("t1", "conn-1", "select 2")
    answer(result())
    await first

    expect(query.run).toHaveBeenCalledTimes(2)
    expect(state().txAction).toBeNull()
  })

  it("does nothing for a tab with no session", async () => {
    await endTx("t1", "commit")

    expect(query.run).not.toHaveBeenCalled()
  })

  it("shows the lost connection, with the transaction that went with it", async () => {
    await open()
    vi.mocked(query.run).mockRejectedValueOnce(
      new AppError("CONN_REFUSED", "gone"),
    )

    await endTx("t1", "commit")

    expect(state()).toMatchObject({
      phase: "failed",
      sessionId: null,
      txStatus: "idle",
      lost: { hadTx: true, connectionKey: "conn-1", database: "" },
    })
  })
})
