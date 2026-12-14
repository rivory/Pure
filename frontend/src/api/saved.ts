import { Delete, Save, Search } from "../../wailsjs/go/app/SavedAPI"
import type { store } from "../../wailsjs/go/models"
import { call } from "./call"

export type SavedQuery = Omit<store.SavedQuery, "convertValues">

// save adds a saved query (id 0), or replaces the SQL of the one with the id.
// VALIDATION says the name is taken, NOT_FOUND that it was deleted.
export function save(query: SavedQuery): Promise<store.SavedQuery> {
  return call(() => Save(query))
}

// search lists the saved queries of a connection whose name or SQL holds needle.
export function search(
  connectionUUID: string,
  needle: string,
): Promise<store.SavedQuery[]> {
  return call(() => Search(connectionUUID, needle))
}

export function remove(id: number): Promise<void> {
  return call(() => Delete(id))
}
