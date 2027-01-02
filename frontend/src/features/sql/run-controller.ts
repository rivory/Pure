import { AppError, query, toAppError } from "@/api"
import type { QueryResult } from "@/api"
import { strings } from "@/shared/strings"
import { toastError, toastInfo, toastSuccess } from "@/shared/toast"
import {
  emptyRun,
  useSessionStore,
  type PageState,
  type Sort,
  type TabPlan,
  type TabRun,
  type TxStatus,
} from "./session-store"
import { useExportStore } from "./results/export-store"
import { picked, type Selection } from "./results/selection"
import { statementRows } from "./results/statement-list"
import { dropStaged, stagedCount, useStagedStore } from "./results/staged-store"
import { useTabsStore } from "./tabs-store"

// Runs a tab's SQL. The state is in the session store; these are plain
// functions, not hooks, so that a keyboard shortcut and a button do the same.

const get = (tabId: string): TabRun =>
  useSessionStore.getState().runs[tabId] ?? emptyRun
const patch = (tabId: string, p: Partial<TabRun>) =>
  useSessionStore.getState().patch(tabId, p)

// Whether the run is still the one of its tab. It is not once the user cancelled
// it before it was sent, or closed the tab: what it was going to do is dropped.
const isCurrent = (tabId: string, runId: string) => get(tabId).runId === runId

// A session being opened, by tab, so that two runs started at once (a double
// click, or a StrictMode effect run twice) share one connection.
interface Opening {
  connectionUUID: string
  database: string
  session: Promise<string>
  // What the tab shows when the run that waits for the session is cancelled.
  cancelled: Partial<TabRun>
}
const opening = new Map<string, Opening>()

// The session of the tab, opened if it has none. That can take many seconds, so
// the caller checks isCurrent before it sends anything on it.
async function ensureSession(
  tabId: string,
  connectionUUID: string,
  database: string,
  cancelled: Partial<TabRun> = {},
): Promise<string> {
  // The tab belongs to this connection from now on, and what was restored is in
  // use.
  useTabsStore.getState().setConnection(tabId, connectionUUID)
  useTabsStore.getState().dismissRestored()

  const existing = get(tabId).sessionId
  if (existing) return existing

  const shared = opening.get(tabId)
  if (
    shared?.connectionUUID === connectionUUID &&
    shared.database === database
  ) {
    shared.cancelled = cancelled
    return shared.session
  }

  const own: Opening = {
    connectionUUID,
    database,
    cancelled,
    session: query
      .openSession(connectionUUID, database)
      .then((id) => {
        // The tab was closed, or went to another connection: nobody else knows
        // this session.
        if (opening.get(tabId) !== own) {
          query.closeSession(id).catch(() => undefined)
          throw new AppError("CANCELLED", "The tab no longer needs it.")
        }
        patch(tabId, { sessionId: id, connectionKey: connectionUUID })
        return id
      })
      .finally(() => {
        if (opening.get(tabId) === own) opening.delete(tabId)
      }),
  }
  opening.set(tabId, own)
  return own.session
}

// Whether the error means the session is gone (the connection was deleted, the
// server dropped it), as opposed to a refusal of this script.
export function lostSession(error: AppError): boolean {
  return ![
    "VALIDATION",
    "BUSY",
    "CONFIRM_REQUIRED",
    "CONFIRM_PRODUCTION",
    "CONFLICT",
  ].includes(error.code)
}

// What a tab forgets when its connection is lost, with what the banner needs to
// reconnect. Changes that wait for a review go too: their rows went with it.
function sessionLost(
  tabId: string,
  hadTx: boolean,
  connectionKey: string,
  database: string,
): Partial<TabRun> {
  dropStaged(tabId)
  return {
    sessionId: null,
    connectionKey: null,
    txStatus: "idle",
    ...noLog,
    lost: { hadTx, connectionKey, database },
  }
}

// Where a run left the session's transaction.
function transaction(result: {
  txStatus: string
  txStatements: number
  txStartedAt: number
}): Partial<TabRun> {
  return {
    txStatus: result.txStatus as TxStatus,
    txStatements: result.txStatements,
    txStartedAt: result.txStartedAt,
  }
}

// The most statements of a transaction that are listed.
export const MAX_TX_LOG = 500

const noLog = { txLog: [], txLogDropped: 0 }

// The list of the open transaction after a run of `sql`: what ran since it began,
// failures too, and nothing once it has ended.
export function nextTxLog(
  run: Pick<TabRun, "txLog" | "txLogDropped">,
  result: Pick<QueryResult, "statements" | "txStartedAt">,
  sql: string,
): Pick<TabRun, "txLog" | "txLogDropped"> {
  if (!result.txStartedAt) return noLog

  let log = run.txLog
  let dropped = run.txLogDropped
  const rows = statementRows(result.statements, sql)
  result.statements.forEach((statement, i) => {
    // The statement that begins one is not part of what it holds.
    if (statement.txBegan) {
      log = []
      dropped = 0
    } else {
      const { sql, summary, failed, durationMs } = rows[i]
      log = [...log, { sql, summary, failed, durationMs }]
    }
  })
  const over = Math.max(log.length - MAX_TX_LOG, 0)
  return { txLog: log.slice(over), txLogDropped: dropped + over }
}

// Whether an export of all the rows has the session of the tab, which is said: a
// run would be refused.
export function exportHasSession(tabId: string): boolean {
  const { job } = useExportStore.getState()
  if (!job?.allRows || job.tabId !== tabId) return false
  toastInfo(strings.export.writingAll, strings.export.tabBusy)
  return true
}

type Columns = { name: string; typeOid: number; tableOid: number }[]

const sameColumns = (a: Columns, b: Columns) =>
  a.length === b.length &&
  a.every(
    (c, i) =>
      c.name === b[i].name &&
      c.typeOid === b[i].typeOid &&
      c.tableOid === b[i].tableOid,
  )

// runTab runs the script on the tab's session, opening it on the first run on
// the connection given. The tab keeps that connection, even if the user selects
// another one later.
export async function runTab(
  tabId: string,
  connectionUUID: string,
  sql: string,
  confirmed = false,
  // The database of the tab; "" is the connection's own.
  database = "",
  // The editor's text before sql, when sql is only a part of it.
  textBefore = "",
  // The sort to keep if the result has these columns.
  kept?: { columns: Columns; sort: Sort },
): Promise<void> {
  const before = get(tabId)
  if (before.phase === "running" || before.txAction || sql.trim() === "") return
  // The rows on screen go away, and the changes staged on them with them.
  if (stagedCount(tabId) > 0) {
    // The changes would be thrown away for nothing.
    if (exportHasSession(tabId)) return
    useStagedStore.getState().ask({
      tabId,
      then: () =>
        void runTab(
          tabId,
          connectionUUID,
          sql,
          confirmed,
          database,
          textBefore,
          kept,
        ),
    })
    return
  }

  const runId = query.newRunId()
  patch(tabId, {
    lost: null,
    phase: "running",
    runId,
    startedAt: Date.now(),
    error: null,
    needsConfirm: null,
    txError: null,
    sql,
    sqlBefore: textBefore,
  })

  try {
    const sessionId = await ensureSession(tabId, connectionUUID, database, {
      phase: "cancelled",
      result: null,
      plan: null,
    })
    if (!isCurrent(tabId, runId)) return
    const result = await query.run(sessionId, runId, sql, confirmed)
    if (!isCurrent(tabId, runId)) return
    const cancelled = result.statements.some(
      (s) => s.error?.code === "CANCELLED",
    )
    const set = result.statements[0]?.set
    const sorted = set && kept && sameColumns(set.columns, kept.columns)
    patch(tabId, {
      phase: cancelled ? "cancelled" : "done",
      result,
      plan: null,
      pages: {},
      pageIndex: {},
      sort: sorted ? { [set.id]: kept.sort } : {},
      selection: {},
      ...nextTxLog(get(tabId), result, sql),
      ...transaction(result),
      runId: null,
      ...(result.schemaChanged
        ? { ddlCommits: get(tabId).ddlCommits + 1 }
        : {}),
    })
    if (sorted && set.rowCount > 0) await showPage(tabId, set, 0)
  } catch (e) {
    if (!isCurrent(tabId, runId)) return
    const error = toAppError(e)
    const production = error.code === "CONFIRM_PRODUCTION"
    if (production || error.code === "CONFIRM_REQUIRED") {
      // Back to what the tab showed before: the dialog asks, nothing ran.
      patch(tabId, {
        phase: before.phase,
        runId: null,
        error: before.error,
        sql: before.sql,
        sqlBefore: before.sqlBefore,
        needsConfirm: {
          sql,
          before: textBefore,
          detail: error.detail ?? "",
          production,
          analyze: false,
        },
      })
      return
    }
    patch(tabId, {
      phase: "failed",
      runId: null,
      error,
      plan: null,
      ...(lostSession(error)
        ? sessionLost(
            tabId,
            before.txStatus !== "idle",
            connectionUUID,
            database,
          )
        : {}),
    })
  }
}

// loseSession forgets the session of a tab after an error that ended it while
// the user was editing rows.
export function loseSession(
  tabId: string,
  error: AppError,
  database = "",
): void {
  const { connectionKey, txStatus } = get(tabId)
  if (!connectionKey) return
  patch(tabId, {
    phase: "failed",
    runId: null,
    error,
    ...sessionLost(tabId, txStatus !== "idle", connectionKey, database),
  })
}

// refreshTab runs the one query of the tab again after its rows were changed,
// and keeps the sort and the page. It is not kept in the history. A plan on
// screen gives way to the rows, as after any run. The rows that were added are
// selected, on the page of the first of them.
export async function refreshTab(
  tabId: string,
  database = "",
  added: string[] = [],
): Promise<void> {
  const before = get(tabId)
  const old = before.result?.statements[0]?.set
  if (!before.sessionId || before.phase === "running" || !old) return

  const runId = query.newRunId()
  patch(tabId, { phase: "running", runId, startedAt: Date.now(), error: null })
  try {
    const result = await query.rerun(before.sessionId, runId, before.sql)
    if (!isCurrent(tabId, runId)) return
    const set = result.statements[0]?.set
    const sort = before.sort[old.id]
    const kept = set && sort && sort.column < set.columns.length
    // Not knowing where they are is no reason to fail: the rows are shown.
    const places =
      set && added.length > 0
        ? await query
            .locate(
              set.id,
              added,
              kept ? sort.column : -1,
              kept ? sort.desc : false,
            )
            .catch(() => null)
        : []
    patch(tabId, {
      phase: result.statements.some((s) => s.error?.code === "CANCELLED")
        ? "cancelled"
        : "done",
      result,
      plan: null,
      pages: {},
      pageIndex: {},
      sort: kept ? { [set.id]: sort } : {},
      selection: set && places?.length ? { [set.id]: picked(places) } : {},
      reveal: set && places?.length ? { [set.id]: places[0] } : {},
      ...transaction(result),
      runId: null,
    })
    if (set) {
      const last = Math.max(Math.ceil(set.rowCount / before.pageSize) - 1, 0)
      const index = places?.length
        ? Math.floor(places[0] / before.pageSize)
        : (before.pageIndex[old.id] ?? 0)
      await showPage(tabId, set, Math.min(index, last))
    }
    if (places && places.length < added.length) {
      const text = strings.editing
      toastInfo(
        text.addedElsewhere(added.length - places.length),
        text.addedElsewhereBody,
      )
    }
  } catch (e) {
    const error = toAppError(e)
    if (!(tabId in useSessionStore.getState().runs)) return
    if (lostSession(error)) loseSession(tabId, error, database)
    else patch(tabId, { phase: "failed", runId: null, error, plan: null })
  }
}

// explainTab asks for the plan of a statement on the tab's session, or measures it
// with `analyze`. The result of the last run stays: the tab only looks busy
// meanwhile, and the transaction is as it was afterwards.
export async function explainTab(
  tabId: string,
  connectionUUID: string,
  statement: { sql: string; before: string },
  {
    analyze = false,
    confirmed = false,
    database = "",
  }: { analyze?: boolean; confirmed?: boolean; database?: string } = {},
): Promise<void> {
  const before = get(tabId)
  const { sql, before: textBefore } = statement
  if (before.phase === "running" || before.txAction || sql.trim() === "") return

  const runId = query.newRunId()
  patch(tabId, {
    lost: null,
    phase: "running",
    runId,
    startedAt: Date.now(),
    needsConfirm: null,
    txError: null,
  })
  // What the tab goes back to. The error of a lost connection went with it.
  const restored: Partial<TabRun> = {
    runId: null,
    ...(before.lost
      ? { phase: "idle", error: null }
      : { phase: before.phase, error: before.error }),
  }
  const withPlan = (p: Partial<TabPlan>): Partial<TabRun> => ({
    ...restored,
    plan: {
      sql,
      before: textBefore,
      // The estimate to go back to from the measured plan of the same text.
      estimate:
        analyze && before.plan?.sql === sql ? before.plan.estimate : null,
      measured: null,
      error: null,
      shown: analyze ? "measured" : "estimate",
      ...p,
    },
  })
  const show = (p: Partial<TabPlan>) => patch(tabId, withPlan(p))
  const refused = (code: string, message: string) => ({
    error: { code, sqlState: "", message, position: -1 },
  })

  try {
    const sessionId = await ensureSession(
      tabId,
      connectionUUID,
      database,
      withPlan(refused("CANCELLED", "")),
    )
    if (!isCurrent(tabId, runId)) return
    const plan = await query.explain(sessionId, runId, sql, analyze, confirmed)
    if (!isCurrent(tabId, runId)) return
    if (plan.error) show({ error: plan.error })
    else show(analyze ? { measured: plan } : { estimate: plan })
  } catch (e) {
    if (!isCurrent(tabId, runId)) return
    const error = toAppError(e)
    const production = error.code === "CONFIRM_PRODUCTION"
    if (production || error.code === "CONFIRM_REQUIRED") {
      patch(tabId, {
        ...restored,
        needsConfirm: {
          sql,
          before: textBefore,
          detail: error.detail ?? "",
          production,
          analyze: true,
        },
      })
    } else if (lostSession(error)) {
      patch(tabId, {
        phase: "failed",
        runId: null,
        error,
        ...sessionLost(
          tabId,
          before.txStatus !== "idle",
          connectionUUID,
          database,
        ),
      })
    } else {
      show(refused(error.code, error.message))
    }
  }
}

// showPlan switches the result area between the rows of the last run and the
// plan, estimated or measured.
export function showPlan(tabId: string, shown: TabPlan["shown"]): void {
  const { plan } = get(tabId)
  if (!plan) return
  patch(tabId, {
    plan: {
      ...plan,
      shown,
      // An ANALYZE that failed is put aside to see the estimate again.
      error: shown === "estimate" ? null : plan.error,
    },
  })
}

// beginTx opens a transaction on the tab's session, opening the session first if
// the tab has none yet.
export async function beginTx(
  tabId: string,
  connectionUUID: string,
  database = "",
): Promise<void> {
  const { phase, txAction, txStatus, lost } = get(tabId)
  if (phase === "running" || txAction || txStatus !== "idle") return

  const runId = query.newRunId()
  patch(tabId, {
    txAction: "begin",
    runId,
    txError: null,
    lost: null,
    ...noLog,
  })
  try {
    const sessionId = await ensureSession(tabId, connectionUUID, database, {
      txAction: null,
      lost,
    })
    if (!isCurrent(tabId, runId)) return
    const result = await query.run(sessionId, runId, "BEGIN", true)
    if (!isCurrent(tabId, runId)) return
    patch(tabId, {
      txAction: null,
      txError: result.statements[0]?.error?.message ?? null,
      ...transaction(result),
      runId: null,
    })
  } catch (e) {
    if (!isCurrent(tabId, runId)) return
    const error = toAppError(e)
    patch(tabId, {
      txAction: null,
      runId: null,
      ...(lostSession(error)
        ? {
            phase: "failed" as const,
            error,
            ...sessionLost(tabId, false, connectionUUID, database),
          }
        : { txError: error.message }),
    })
  }
}

// endTx commits or rolls back the tab's open transaction. The editor's text and
// the result on screen stay as they are.
export async function endTx(
  tabId: string,
  action: "commit" | "rollback",
  database = "",
): Promise<void> {
  const { sessionId, connectionKey, phase, txAction } = get(tabId)
  if (!sessionId || !connectionKey || phase === "running" || txAction) return

  const runId = query.newRunId()
  patch(tabId, { txAction: action, txError: null, runId })

  try {
    const result = await query.run(sessionId, runId, action.toUpperCase(), true)
    if (!isCurrent(tabId, runId)) return
    const failure = result.statements[0]?.error?.message ?? null
    patch(tabId, {
      txAction: null,
      txError: failure,
      ...(result.txStatus === "idle" ? noLog : {}),
      ...transaction(result),
      runId: null,
      ...(result.schemaChanged
        ? { ddlCommits: get(tabId).ddlCommits + 1 }
        : {}),
    })
    if (!failure) {
      toastSuccess(
        action === "commit" ? strings.sql.committed : strings.sql.rolledBack,
      )
    }
  } catch (e) {
    if (!isCurrent(tabId, runId)) return
    const error = toAppError(e)
    patch(tabId, {
      txAction: null,
      runId: null,
      ...(lostSession(error)
        ? {
            phase: "failed" as const,
            error,
            ...sessionLost(tabId, true, connectionKey, database),
          }
        : { txError: error.message }),
    })
  }
}

// reconnect opens a new session for a tab whose connection was lost, once. It
// runs nothing: the next run uses the session.
export async function reconnect(tabId: string): Promise<void> {
  const { lost, reconnecting } = get(tabId)
  if (!lost || reconnecting) return

  patch(tabId, { reconnecting: true })
  // The tab may have been closed meanwhile, or may have started a run, which
  // says itself how it ended.
  const end = (p: Partial<TabRun>) => {
    if (!(tabId in useSessionStore.getState().runs)) return
    patch(tabId, {
      reconnecting: false,
      ...(get(tabId).lost === lost ? p : {}),
    })
  }
  try {
    await ensureSession(tabId, lost.connectionKey, lost.database)
    end({ lost: null, error: null, phase: "idle" })
  } catch (e) {
    end({ error: toAppError(e) })
  }
}

// The page sizes the user can choose; 500 is the most, the size of the first
// rows that come with a run.
export const PAGE_SIZES = [25, 50, 100, 250, 500]

// setPageSize changes the rows per page and goes back to the first page.
export function setPageSize(tabId: string, size: number): void {
  patch(tabId, { pageSize: size, pageIndex: {}, pages: {} })
  // The first rows that came with the run are not in the sorted order.
  const { result, sort } = get(tabId)
  for (const statement of result?.statements ?? []) {
    if (statement.set && sort[statement.set.id]) {
      void showPage(tabId, statement.set, 0)
    }
  }
}

// toggleSort goes from no sort to ascending, descending and back for a column of
// a result set, and shows its first page. `shown` are the rows on screen, which
// stay until the sorted ones arrive.
export async function toggleSort(
  tabId: string,
  set: { id: string; rowCount: number; rows: unknown[][] },
  column: number,
  shown: unknown[][],
  shownIds: number[] = [],
): Promise<void> {
  const run = get(tabId)
  const now = run.sort[set.id]
  const sort = { ...run.sort }
  if (now?.column !== column) sort[set.id] = { column, desc: false }
  else if (!now.desc) sort[set.id] = { column, desc: true }
  else delete sort[set.id]
  // The numbers of a selection mean other rows in another order.
  const selection = { ...run.selection }
  delete selection[set.id]
  patch(tabId, {
    sort,
    selection,
    pages: {
      ...run.pages,
      // Of no page: only the rows to keep on screen.
      [set.id]: {
        start: -1,
        rows: shown,
        rowIds: shownIds,
        loading: false,
        evicted: false,
        error: null,
      },
    },
  })
  await showPage(tabId, set, 0)
}

// select sets the rows selected in a result set, null for none.
export function select(
  tabId: string,
  setId: string,
  rows: Selection | null,
): void {
  const selection = { ...get(tabId).selection }
  if (rows) selection[setId] = rows
  else delete selection[setId]
  patch(tabId, { selection })
}

// showPage goes to a page (from 0) of a result set of the tab's last run. The
// first 500 rows came with the run; a page beyond them is asked of the server,
// one at a time.
export async function showPage(
  tabId: string,
  set: { id: string; rowCount: number; rows: { length: number } },
  index: number,
): Promise<void> {
  const run = get(tabId)
  const size = run.pageSize
  const start = index * size
  const end = Math.min(start + size, set.rowCount)
  patch(tabId, { pageIndex: { ...run.pageIndex, [set.id]: index } })
  const sort = run.sort[set.id]
  if (!sort && end <= set.rows.length) return

  const known = run.pages[set.id]
  if (known?.start === start && (known.loading || known.rows.length > 0)) return

  const result = run.result
  const setPage = (p: Partial<PageState>) => {
    const now = get(tabId)
    // The tab ran something else, or went to another page, meanwhile.
    if (now.result !== result || now.pageIndex[set.id] !== index) return
    if (now.sort[set.id] !== sort) return
    patch(tabId, {
      pages: {
        ...now.pages,
        [set.id]: {
          start,
          rows: [],
          rowIds: [],
          loading: false,
          evicted: false,
          error: null,
          ...p,
        },
      },
    })
  }

  // While a sort is applied the rows on screen stay, so the table does not jump.
  setPage({
    loading: true,
    ...(sort && known ? { rows: known.rows, rowIds: known.rowIds } : {}),
  })
  try {
    const page = sort
      ? await query.getSortedPage(
          set.id,
          start,
          end - start,
          sort.column,
          sort.desc,
        )
      : await query.getPage(set.id, start, end - start)
    setPage({ rows: page.rows, rowIds: page.rowIds })
  } catch (e) {
    const error = toAppError(e)
    setPage(
      error.code === "NOT_FOUND" ? { evicted: true } : { error: error.message },
    )
  }
}

// cancelTab asks the server to stop the run of the tab. The run itself ends
// with the statement's CANCELLED error, so nothing is changed here. While the
// session is being opened nothing was sent: the run is dropped at once, and the
// session stays for the next one.
export async function cancelTab(tabId: string): Promise<void> {
  const { runId } = get(tabId)
  if (!runId) return
  const waited = opening.get(tabId)
  if (waited) {
    patch(tabId, { ...waited.cancelled, runId: null })
    return
  }
  try {
    await query.cancel(runId)
  } catch (e) {
    // NOT_FOUND, or another run by now: it ended before the cancel arrived.
    if (toAppError(e).code !== "NOT_FOUND" && isCurrent(tabId, runId)) {
      toastError(e)
    }
  }
}

// closeTabSession ends a tab's run and its session, rolling back what it left
// open. The caller asks the user first when a transaction is open.
export async function closeTabSession(tabId: string): Promise<void> {
  const { runId, sessionId } = get(tabId)
  useStagedStore.getState().forget(tabId)
  useSessionStore.getState().remove(tabId)
  // A session still being opened is closed as soon as it is there.
  opening.delete(tabId)
  if (!sessionId) return
  // Not waited for: closing the session stops its run too.
  if (runId) query.cancel(runId).catch(() => undefined)
  await query.closeSession(sessionId).catch(() => undefined)
}

// Forgets every tab's session ID; the sessions were closed by the backend.
export function forgetSessions(): void {
  useSessionStore.setState({ runs: {} })
  useStagedStore.setState(useStagedStore.getInitialState(), true)
  opening.clear()
}
