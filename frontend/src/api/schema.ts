import {
  GetTableInfo,
  ListDatabase,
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
