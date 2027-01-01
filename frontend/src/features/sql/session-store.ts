import { create } from "zustand"
import type { AppError, Plan, QueryResult, StatementError } from "@/api"

// What a query tab is doing, apart from its text. It lives here and not in the
// tabs store: it is not saved with the tab, and it changes while a run goes on.
import type { Selection } from "./results/selection"

export type RunPhase = "idle" | "running" | "done" | "cancelled" | "failed"

export type TxStatus = "idle" | "in_transaction" | "failed"

export interface TabRun {
  // The session of the tab (its own connection to the database), or null before
  // the first run and after it was lost.
  sessionId: string | null
  // The connection the session was opened on. The tab keeps it, even if the
  // user selects another connection later.
  connectionKey: string | null
  phase: RunPhase
  runId: string | null
  // When the run started, in milliseconds, for the "Running for 4 s" line.
  startedAt: number | null
  txStatus: TxStatus
  result: QueryResult | null
  // The script that produced result, so a position can be turned into a line.
  sql: string
  // What the editor held before sql, when only a part of it was run, so that a
  // line number is one of the editor.
  sqlBefore: string
  // A rejection that is not about a statement (the connection was lost, the
  // script was refused).
  error: AppError | null
  // The script that needs the user's yes (an UPDATE without WHERE, for
  // example), with the lines that say why.
  needsConfirm: {
    sql: string
    before: string
    detail: string
    production: boolean
    // It is asked for to measure the statement (see TabPlan), not to run it.
    analyze: boolean
  } | null
  // The plan of the last statement explained, or null; a run takes it away.
  plan: TabPlan | null
  // Set when the connection was lost: the banner offers to reconnect.
  lost: { hadTx: boolean; connectionKey: string; database: string } | null
  reconnecting: boolean
  // Commit or Rollback was pressed and the server has not answered.
  txAction: "begin" | "commit" | "rollback" | null
  // The statements run in the open transaction, and when it began (Unix
  // milliseconds); 0 when there is none.
  txStatements: number
  txStartedAt: number
  // The statements of the open transaction, and how many of the first ones were
  // let go to keep the list short.
  txLog: TxLogEntry[]
  txLogDropped: number
  // Why the last Commit or Rollback failed.
  txError: string | null
  // How many times the tab has committed a change of the structure, so the
  // schema is read again (see features/schema/refresh.ts).
  ddlCommits: number
  // The rows of the page on screen when they are not among the first ones that
  // came with the run, by result set.
  pages: Record<string, PageState>
  // Rows per page, kept from one run to the next.
  pageSize: number
  // The page on screen (from 0), by result set.
  pageIndex: Record<string, number>
  // The column a result set is sorted by, if it is.
  sort: Record<string, Sort>
  // The rows selected in a result set.
  selection: Record<string, Selection>
  // The row of a result set to bring into sight when it is shown: the first of
  // those just added.
  reveal: Record<string, number>
}

export interface TabPlan {
  // The statement that was explained, and the editor's text before it.
  sql: string
  before: string
  estimate: Plan | null
  // The plan with the rows and times of a run (EXPLAIN ANALYZE).
  measured: Plan | null
  // Why the last explain gave no plan. It has no sqlState when it was refused
  // before it reached the server.
  error: StatementError | null
  // What the result area shows; "rows" is the result of the last run.
  shown: "rows" | "estimate" | "measured"
}

export interface Sort {
  column: number
  desc: boolean
}

export interface TxLogEntry {
  sql: string
  summary: string
  failed: boolean
  durationMs: number
}

export interface PageState {
  // The row the page starts at.
  start: number
  rows: unknown[][]
  // The numbers that name the rows in a change, whatever the sort.
  rowIds: number[]
  loading: boolean
  // The server no longer has the set: the user runs the query again.
  evicted: boolean
  error: string | null
}

export const emptyRun: TabRun = {
  sessionId: null,
  connectionKey: null,
  phase: "idle",
  runId: null,
  startedAt: null,
  txStatus: "idle",
  result: null,
  sql: "",
  sqlBefore: "",
  error: null,
  needsConfirm: null,
  plan: null,
  lost: null,
  reconnecting: false,
  txAction: null,
  txStatements: 0,
  txStartedAt: 0,
  txLog: [],
  txLogDropped: 0,
  txError: null,
  ddlCommits: 0,
  pages: {},
  pageSize: 100,
  pageIndex: {},
  sort: {},
  selection: {},
  reveal: {},
}

interface SessionState {
  runs: Record<string, TabRun>
  patch: (tabId: string, patch: Partial<TabRun>) => void
  remove: (tabId: string) => void
}

export const useSessionStore = create<SessionState>((set) => ({
  runs: {},
  patch: (tabId, patch) =>
    set(({ runs }) => ({
      runs: { ...runs, [tabId]: { ...(runs[tabId] ?? emptyRun), ...patch } },
    })),
  remove: (tabId) =>
    set(({ runs }) => {
      const rest = { ...runs }
      delete rest[tabId]
      return { runs: rest }
    }),
}))

// The run state of a tab; an empty one for a tab that never ran.
export function useTabRun(tabId: string): TabRun {
  return useSessionStore((s) => s.runs[tabId] ?? emptyRun)
}
