import {
  Apply,
  Cancel,
  CellText,
  CloseAllSessions,
  CloseSession,
  Conditions,
  CopyResult,
  Explain,
  ExportPreview,
  ExportResult,
  Filter,
  Find,
  GetPage,
  GetSortedPage,
  Hold,
  Locate,
  OpenSession,
  Preview,
  RowIDs,
  RowValues,
  Run,
  Statements,
} from "../../wailsjs/go/app/QueryAPI"
import { query } from "../../wailsjs/go/models"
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

// rerun runs a script again to show its rows after they were changed. It is not
// kept in the history.
export function rerun(
  sessionId: string,
  runId: string,
  sql: string,
): Promise<query.Result> {
  return call(() =>
    Run(sessionId, runId, {
      sql,
      policy: "user",
      confirmed: false,
      unrecorded: true,
    }),
  )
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

// conditions returns the conditions of the WHERE of a SELECT from one table, those
// that AND joins, as they are written; none for any other SQL.
export function conditions(sql: string): Promise<string[]> {
  return call(() => Conditions(sql))
}

// A change of those conditions: by the value of a cell of the result of the SQL
// (row is its number, as in Change), or without one, by its place, or any.
export type FilterChange =
  | {
      kind: "include" | "exclude"
      resultId: string
      row: number
      column: number
    }
  | { kind: "remove"; condition: number }
  | { kind: "clear" }

// filter returns the SQL with its conditions changed, and runs nothing. It
// rejects with VALIDATION what it does not recognise.
export function filter(
  sessionId: string,
  sql: string,
  change: FilterChange,
): Promise<string> {
  return call(() => Filter(sessionId, { sql, ...change }))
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

// rowIds are the numbers that name the rows selected in a change set, whatever
// the sort. The arguments are those of copyResult.
export function rowIds(
  resultId: string,
  column: number,
  desc: boolean,
  spans: { from: number; to: number }[],
): Promise<number[]> {
  return call(() => RowIDs(resultId, column, desc, spans))
}

// hold keeps a result set in memory while it has changes waiting, or lets it go.
export function hold(resultId: string, held: boolean): Promise<void> {
  return call(() => Hold(resultId, held))
}

// cellText reads the whole value of a cell as PostgreSQL writes it. A cell that
// changed since it was read rejects with CONFLICT.
export function cellText(
  sessionId: string,
  resultId: string,
  row: number,
  column: number,
): Promise<string> {
  return call(() => CellText(sessionId, resultId, row, column))
}

// The value of a cell, by the number of its column. Null is NULL, "" is an empty
// text.
export interface CellChange {
  column: number
  value: string | null
}

// A change of one row, or a new row. `row` says nothing for a new one, and the
// columns that are not in its `set` get their default.
export interface Change {
  resultId: string
  row: number
  kind: "update" | "delete" | "insert"
  set?: CellChange[]
}

// rowValues reads a row from the table for a copy of it to start from, without
// its primary key and the columns the database fills in. A row that changed since
// it was read rejects with CONFLICT.
export function rowValues(
  sessionId: string,
  resultId: string,
  row: number,
): Promise<CellChange[]> {
  return call(() => RowValues(sessionId, resultId, row)) as Promise<
    CellChange[]
  >
}

// locate returns the places, in the order on screen, of the rows that apply
// added (its `added`), in a result read after it. Those the query does not
// return are left out. column and desc are those of copyResult.
export function locate(
  resultId: string,
  added: string[],
  column: number,
  desc: boolean,
): Promise<number[]> {
  return call(() => Locate(resultId, added, column, desc))
}

// The generated type has no null, which means NULL here.
const wire = (changes: Change[]) => ({ changes }) as unknown as query.ChangeSet

// preview checks changes and says what they would do. It writes nothing.
export function preview(
  sessionId: string,
  changes: Change[],
): Promise<query.Review> {
  return call(() => Preview(sessionId, wire(changes)))
}

// apply writes all the changes in one transaction, or none: result.failed says
// why. It rejects when the changes were refused before anything was sent
// (CONFIRM_PRODUCTION until confirmed is set, for one) or the connection was
// lost. runId is as in run.
export function apply(
  sessionId: string,
  runId: string,
  changes: Change[],
  confirmed: boolean = false,
): Promise<query.ApplyResult> {
  return call(() => Apply(sessionId, runId, wire(changes), confirmed))
}

// What to export, and how. column, desc and spans are as in copyResult; allRows
// runs the query again, read-only, for the rows that were not kept.
export interface ExportSpec {
  resultId: string
  format: "csv" | "json" | "insert"
  table: string
  column: number
  desc: boolean
  spans: { from: number; to: number }[]
  allRows: boolean
  // For CSV: the names of the columns first, and NULL as that word.
  header: boolean
  nullWord: boolean
}

// The data of the progress events of an export. total is 0 when it is not known,
// cut counts the binary values too long to have been kept whole.
export interface ExportProgress {
  rows: number
  total: number
  bytes: number
  cut: number
}

// exportResult asks where to save and resolves with the path, or "" when the
// user closed the dialog. The file is then written as the job `jobId` (from
// newRunId): listen with jobEvents before calling, since a short export can end
// first. cancel(jobId) stops it.
export function exportResult(
  jobId: string,
  spec: ExportSpec,
  suggestedName: string,
): Promise<string> {
  return call(() =>
    ExportResult(jobId, query.ExportSpec.createFrom(spec), suggestedName),
  )
}

// exportPreview returns the first lines exportResult would write.
export function exportPreview(spec: ExportSpec): Promise<string> {
  return call(() => ExportPreview(query.ExportSpec.createFrom(spec)))
}

// cancel stops the run or the export with this ID. Once the run has ended it rejects with
// NOT_FOUND, which the caller can ignore.
export function cancel(runId: string): Promise<void> {
  return call(() => Cancel(runId))
}
