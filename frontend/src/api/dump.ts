import {
  ChoosePgDump,
  FindTools,
  StartDump,
} from "../../wailsjs/go/app/DumpAPI"
import { dump, type app } from "../../wailsjs/go/models"
import { call } from "./call"

// A dump is the work of pg_dump, a program of PostgreSQL that has to be on the
// computer.

export type DumpTools = dump.Tools
export type DumpTool = dump.Tool

export interface DumpSpec {
  connUuid: string
  // "" is the connection's own database.
  database: string
  scope: "database" | "schemas" | "tables"
  schemas: string[]
  // Their partitions come with them.
  tables: { schema: string; name: string }[]
  content: "all" | "schema" | "data"
  // SQL for psql, or the archive of pg_restore.
  format: "plain" | "custom"
}

// The data of the progress events. table is "" while the structure is read;
// tables is how many were begun. pg_dump does not know a total. warnings are its
// own words, in the last event.
export interface DumpProgress {
  table: string
  tables: number
  bytes: number
  warnings: string
}

// findTools says which pg_dump can dump a database, or what is missing. It asks
// the server for its version. safeFrom is set when that pg_dump lacks security
// fixes, and then it can only write an archive.
export function findTools(
  connUUID: string,
  database: string,
): Promise<DumpTools> {
  return call(() => FindTools(connUUID, database))
}

// choosePgDump opens a file dialog and keeps the choice. It resolves with null
// when the user closed it.
export function choosePgDump(): Promise<DumpTool | null> {
  return call(() => ChoosePgDump())
}

// startDump asks where to save and begins. path is "" when the user closed the
// dialog; restore is the command that reads the file back, "" when none is safe to
// give. The job works like
// that of query.exportResult, and query.cancel(jobId) stops it.
export function startDump(
  jobId: string,
  spec: DumpSpec,
): Promise<app.DumpStarted> {
  return call(() => StartDump(jobId, dump.Spec.createFrom(spec)))
}
