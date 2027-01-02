import {
  Cancel,
  ChooseFile,
  Preview,
  Start,
  Table,
} from "../../wailsjs/go/app/ImportAPI"
import { csvimport } from "../../wailsjs/go/models"
import { call } from "./call"

// How a CSV file is read. `null` is what stands for NULL: an empty value that is
// not "" (unquoted), any empty value (empty), or the word NULL (word).
export interface CsvOptions {
  separator: "," | ";" | "\t" | "|"
  encoding: "utf-8" | "utf-16" | "windows-1252"
  header: boolean
  null: "unquoted" | "empty" | "word"
}

// A file the user chose. Only Go knows where it is: the token names it.
export interface CsvFile {
  token: string
  name: string
  size: number
  // How the file seems to be written.
  options: CsvOptions
}

// The first rows as the options read them. null is NULL, and problem says why
// the rows after these cannot be read.
export interface CsvPreview {
  columns: string[]
  rows: (string | null)[][]
  problem?: string
}

// database is "" for the connection's own.
export interface CsvTarget {
  connectionUuid: string
  database: string
  schema: string
  table: string
}

// refusal says why nothing can be imported into the table, excluded why a column
// cannot be written. A row without a value for a required column is refused.
export type CsvTable = Omit<csvimport.Table, "convertValues">

export interface CsvSpec {
  target: CsvTarget
  options: CsvOptions
  // The column of the table for each column of the file, "" to leave it out.
  columns: string[]
  confirmed: boolean
}

// The data of the progress events. The last one has the outcome: rows is how
// many were written, and leftOut how many a trigger did not let in.
export interface CsvProgress {
  rows: number
  bytes: number
  total: number
  finishing: boolean
  leftOut: number
}

// chooseFile opens the file dialog. It resolves with null when the user closed
// it. The file before it can no longer be used.
export async function chooseFile(): Promise<CsvFile | null> {
  const file = await call(() => ChooseFile())
  return file.token ? (file as unknown as CsvFile) : null
}

export function preview(
  token: string,
  options: CsvOptions,
): Promise<CsvPreview> {
  return call(() => Preview(token, options))
}

export function table(target: CsvTarget): Promise<CsvTable> {
  return call(() => Table(target))
}

// start begins the job `jobId` (from query.newRunId): listen with jobEvents
// before calling. An error event means that nothing was written, unless its
// message says otherwise. CONFIRM_PRODUCTION asks for spec.confirmed.
export function start(
  jobId: string,
  token: string,
  spec: CsvSpec,
): Promise<void> {
  return call(() => Start(jobId, token, csvimport.Spec.createFrom(spec)))
}

// cancel stops an import. Once it has ended it rejects with NOT_FOUND, which the
// caller can ignore.
export function cancel(jobId: string): Promise<void> {
  return call(() => Cancel(jobId))
}
