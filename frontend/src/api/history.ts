import { Search } from "../../wailsjs/go/app/HistoryAPI"
import type { store } from "../../wailsjs/go/models"
import { call } from "./call"

export type PastRun = store.HistoryEntry

// search lists what was run on a connection whose SQL holds needle, the newest
// first, a page at a time: `before` is the id of the last one of the page before.
export function search(
  connectionUUID: string,
  needle: string,
  before = 0,
): Promise<PastRun[]> {
  return call(() => Search(connectionUUID, needle, before))
}
