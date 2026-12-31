import {
  Cancel,
  CloseAllSessions,
  CloseSession,
  CopyResult,
  Explain,
  Find,
  GetPage,
  GetSortedPage,
  OpenSession,
  Run,
  Statements,
} from "../../wailsjs/go/app/QueryAPI"
import type { query } from "../../wailsjs/go/models"
import { call } from "./call"

// The SQL of a tab runs on a session: its own connection, so a transaction and
// settings such as search_path last between runs. The query screen comes with
// the last PR of stage S1; nothing calls these yet.

// openSession opens a session on a database of the saved connection (its own
// database when database is empty) and returns the session ID.
export function openSession(
  connUUID: string,
  database: string = "",
): Promise<string> {
  return call(() => OpenSession(connUUID, database))
}

// closeSession rolls back what the session left open and closes it. Closing a
// session that is gone is not an error.
export function closeSession(sessionId: string): Promise<void> {
  return call(() => CloseSession(sessionId))
}

// closeAllSessions closes every session. The window calls it once when it
// loads: a reload forgets the session IDs but leaves the connections open.
export function closeAllSessions(): Promise<void> {
  return call(() => CloseAllSessions())
}

// newRunId makes the ID of a run. It is chosen here, before the call, so that
// cancel can stop the run while it is still going.
export function newRunId(): string {
  return crypto.randomUUID()
}

// run runs a script and resolves when it is over. A statement that fails or is
// cancelled is in the result (statements[i].error). A script that changes data
// in bulk rejects with CONFIRM_REQUIRED, whose detail says which statements;
// run it again with confirmed set once the user agrees.
export function run(
  sessionId: string,
  runId: string,
  sql: string,
  confirmed: boolean = false,
): Promise<query.Result> {
  return call(() => Run(sessionId, runId, { sql, policy: "user", confirmed }))
}

// explain returns the plan of one statement; with analyze, it runs to be measured,
// and what it wrote is rolled back. A statement that fails or is cancelled is in
// the plan (error). Measuring one that writes rejects with CONFIRM_REQUIRED or
// CONFIRM_PRODUCTION until confirmed is set.
export function explain(
  sessionId: string,
  runId: string,
  sql: string,
  analyze: boolean = false,
  confirmed: boolean = false,
): Promise<query.Plan> {
  return call(() => Explain(sessionId, runId, { sql, analyze, confirmed }))
}

// statements cuts a script into its statements. start and end are byte offsets
// in the script (UTF-8), not indexes of the string.
export function statements(script: string): Promise<query.Statement[]> {
  return call(() => Statements(script))
}

// getPage returns limit rows (1 to 1000) of a result set from offset. A result
// dropped to free memory rejects with NOT_FOUND: run the query again.
export function getPage(
  resultId: string,
  offset: number,
  limit: number,
): Promise<query.Page> {
  return call(() => GetPage(resultId, offset, limit))
}

// getSortedPage is getPage with the rows ordered by one column (from 0), NULLs
// last. The query is not run again.
export function getSortedPage(
  resultId: string,
  offset: number,
  limit: number,
  column: number,
  desc: boolean,
): Promise<query.Page> {
  return call(() => GetSortedPage(resultId, offset, limit, column, desc))
}

// find lists the cells of a result set holding a text, over every row kept.
// column and desc are the sort on screen, column -1 for none.
export function find(
  resultId: string,
  needle: string,
  column: number,
  desc: boolean,
): Promise<query.Found> {
  return call(() => Find(resultId, needle, column, desc))
}

// copyResult writes rows of a result set as text: CSV, JSON, INSERT statements
// into `table`, or tab-separated values, in the order on screen (column -1 for
// none). `spans` are the rows selected, none for every row kept.
export function copyResult(
  resultId: string,
  format: "csv" | "json" | "insert" | "tsv",
  table: string,
  column: number,
  desc: boolean,
  spans: { from: number; to: number }[],
): Promise<query.Copied> {
  return call(() => CopyResult(resultId, format, table, column, desc, spans))
}

// cancel stops the run with this ID. Once the run has ended it rejects with
// NOT_FOUND, which the caller can ignore.
export function cancel(runId: string): Promise<void> {
  return call(() => Cancel(runId))
}
