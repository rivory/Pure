import {
  GetSnapshot,
  GetTableInfo,
  ListDatabase,
  ListDatabaseNames,
  ListTableForDatabase,
  ListTables,
} from "../../wailsjs/go/app/SchemaAPI"
import type { model, schema } from "../../wailsjs/go/models"
import { call } from "./call"

export function listDatabases(): Promise<Array<model.Database>> {
  return call(() => ListDatabase())
}

export function listTables(connUUID: string): Promise<Array<string>> {
  return call(() => ListTables(connUUID))
}

export function getTableInfo(
  connUUID: string,
): Promise<Array<schema.TableInfo>> {
  return call(() => GetTableInfo(connUUID))
}

export function listTableForDatabase(db: string): Promise<Array<string>> {
  return call(() => ListTableForDatabase(db))
}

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
