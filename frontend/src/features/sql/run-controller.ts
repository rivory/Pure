import { type AppError, query, toAppError } from "@/api"
import {
  emptyRun,
  useSessionStore,
  type PageState,
  type TabRun,
  type TxStatus,
} from "./session-store"

// Runs a tab's SQL. The state is in the session store; these are plain
// functions, not hooks, so that a keyboard shortcut and a button do the same.

const get = (tabId: string): TabRun =>
  useSessionStore.getState().runs[tabId] ?? emptyRun
const patch = (tabId: string, p: Partial<TabRun>) =>
  useSessionStore.getState().patch(tabId, p)

// A session being opened, by tab, so that two runs started at once (a double
// click, or a StrictMode effect run twice) share one connection.
const opening = new Map<string, Promise<string>>()

async function ensureSession(
  tabId: string,
  connectionUUID: string,
): Promise<string> {
  const existing = get(tabId).sessionId
  if (existing) return existing

  let pending = opening.get(tabId)
  if (!pending) {
    pending = query
      .openSession(connectionUUID)
      .then((id) => {
        patch(tabId, { sessionId: id, connectionKey: connectionUUID })
        return id
      })
      .finally(() => opening.delete(tabId))
    opening.set(tabId, pending)
  }
  return pending
}

// Whether the error means the session is gone (the connection was deleted, the
// server dropped it), as opposed to a refusal of this script.
function lostSession(error: AppError): boolean {
  return !["VALIDATION", "BUSY", "CONFIRM_REQUIRED"].includes(error.code)
}

// runTab runs the script on the tab's session, opening it on the first run on
// the connection given. The tab keeps that connection, even if the user selects
// another one later.
export async function runTab(
  tabId: string,
  connectionUUID: string,
  sql: string,
  confirmed = false,
): Promise<void> {
  const before = get(tabId)
  if (before.phase === "running" || sql.trim() === "") return

  const runId = query.newRunId()
  patch(tabId, {
    lost: null,
    phase: "running",
    runId,
    startedAt: Date.now(),
    error: null,
    needsConfirm: null,
    sql,
  })

  try {
    const sessionId = await ensureSession(tabId, connectionUUID)
    const result = await query.run(sessionId, runId, sql, confirmed)
    const cancelled = result.statements.some(
      (s) => s.error?.code === "CANCELLED",
    )
    patch(tabId, {
      phase: cancelled ? "cancelled" : "done",
      result,
      pages: {},
      txStatus: result.txStatus as TxStatus,
      runId: null,
    })
  } catch (e) {
    const error = toAppError(e)
    if (error.code === "CONFIRM_REQUIRED") {
      // Back to what the tab showed before: the dialog asks, nothing ran.
      patch(tabId, {
        phase: before.phase,
        runId: null,
        error: before.error,
        sql: before.sql,
        needsConfirm: { sql, detail: error.detail ?? "" },
      })
      return
    }
    patch(tabId, {
      phase: "failed",
      runId: null,
      error,
      ...(lostSession(error)
        ? {
            sessionId: null,
            connectionKey: null,
            txStatus: "idle" as const,
            lost: {
              hadTx: before.txStatus !== "idle",
              connectionKey: connectionUUID,
            },
          }
        : {}),
    })
  }
}

// reconnect opens a new session for a tab whose connection was lost, once. It
// runs nothing: the next run uses the session.
export async function reconnect(tabId: string): Promise<void> {
  const { lost, reconnecting } = get(tabId)
  if (!lost || reconnecting) return

  patch(tabId, { reconnecting: true })
  try {
    await ensureSession(tabId, lost.connectionKey)
    patch(tabId, {
      lost: null,
      reconnecting: false,
      error: null,
      phase: "idle",
    })
  } catch (e) {
    patch(tabId, { reconnecting: false, error: toAppError(e) })
  }
}

const emptyPage: PageState = {
  rows: [],
  loading: false,
  evicted: false,
  error: null,
}

// How many rows one click on Load more brings.
export const PAGE_ROWS = 500

// loadMore brings the next rows of a result set of the tab's last run.
export async function loadMore(
  tabId: string,
  setId: string,
  loaded: number,
): Promise<void> {
  const run = get(tabId)
  const current = run.pages[setId]
  if (current?.loading || current?.evicted) return

  const result = run.result
  const setPage = (p: Partial<PageState>) => {
    // The tab ran something else meanwhile: this answer is not for it.
    if (get(tabId).result !== result) return
    const pages = get(tabId).pages
    patch(tabId, {
      pages: {
        ...pages,
        [setId]: { ...emptyPage, ...pages[setId], ...p },
      },
    })
  }

  setPage({ loading: true, error: null })
  try {
    const page = await query.getPage(setId, loaded, PAGE_ROWS)
    setPage({
      loading: false,
      rows: [...(get(tabId).pages[setId]?.rows ?? []), ...page.rows],
    })
  } catch (e) {
    const error = toAppError(e)
    setPage(
      error.code === "NOT_FOUND"
        ? { loading: false, evicted: true }
        : { loading: false, error: error.message },
    )
  }
}

// cancelTab asks the server to stop the run of the tab. The run itself ends
// with the statement's CANCELLED error, so nothing is changed here.
export async function cancelTab(tabId: string): Promise<void> {
  const { runId } = get(tabId)
  if (!runId) return
  try {
    await query.cancel(runId)
  } catch (e) {
    // The run ended before the cancel arrived.
    if (toAppError(e).code !== "NOT_FOUND") throw e
  }
}

// closeTabSession ends a tab's run and its session, rolling back what it left
// open. The caller asks the user first when a transaction is open.
export async function closeTabSession(tabId: string): Promise<void> {
  const { sessionId } = get(tabId)
  await cancelTab(tabId).catch(() => undefined)
  useSessionStore.getState().remove(tabId)
  opening.delete(tabId)
  if (sessionId) await query.closeSession(sessionId).catch(() => undefined)
}

// Forgets every tab's session ID; the sessions were closed by the backend.
export function forgetSessions(): void {
  useSessionStore.setState({ runs: {} })
  opening.clear()
}
