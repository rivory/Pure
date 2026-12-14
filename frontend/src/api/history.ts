import { Search } from "../../wailsjs/go/app/HistoryAPI"
import type { store } from "../../wailsjs/go/models"
import { call } from "./call"

// searchHistory lists what was run on a connection whose SQL holds needle, the
// newest first.
export function search(
  connectionUUID: string,
  needle: string,
): Promise<store.HistoryEntry[]> {
  return call(() => Search(connectionUUID, needle))
}
