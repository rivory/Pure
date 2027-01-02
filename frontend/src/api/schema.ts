import {
  GetDefinitions,
  GetSnapshot,
  ListDatabaseNames,
} from "../../wailsjs/go/app/SchemaAPI"
import type { schema } from "../../wailsjs/go/models"
import { call } from "./call"

// listDatabaseNames returns the names of the databases a saved connection's
// server accepts connections to.
export function listDatabaseNames(connUUID: string): Promise<Array<string>> {
  return call(() => ListDatabaseNames(connUUID))
}

// getSnapshot returns the structure of a database of a saved connection (its
// own database when database is ""). The backend keeps it until refresh is true.
export function getSnapshot(
  connUUID: string,
  database: string,
  refresh = false,
): Promise<schema.Snapshot> {
  return call(() => GetSnapshot(connUUID, database, refresh))
}

// getDefinitions returns the constraints and indexes of one table, and the
// SELECT of a view, as SQL. The snapshot, which gives the oid, leaves them out:
// writing them for every table is slow.
export function getDefinitions(
  connUUID: string,
  database: string,
  oid: number,
): Promise<schema.Definitions> {
  return call(() => GetDefinitions(connUUID, database, oid))
}
