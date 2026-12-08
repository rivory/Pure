import { Cancel, Query } from "../../wailsjs/go/app/QueryAPI"
import type { query } from "../../wailsjs/go/models"
import { call } from "./call"

// Query calls stay off in the UI until the query engine (stage S1). These
// wrappers exist so that the API layer is complete; nothing calls them yet.

export function run(connUUID: string, sql: string): Promise<query.QueryResult> {
  return call(() => Query(connUUID, sql))
}

export function cancel(id: string): Promise<void> {
  return call(() => Cancel(id))
}
