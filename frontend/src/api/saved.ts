import {
  Delete,
  Rename,
  Restore,
  Save,
  Search,
} from "../../wailsjs/go/app/SavedAPI"
import type { store } from "../../wailsjs/go/models"
import { call } from "./call"

export type SavedQuery = Omit<store.SavedQuery, "convertValues">
// A saved query as it was when it was deleted, to give back to restore.
export type DeletedQuery = store.DeletedQuery

// What save is given: Go writes the time itself.
export type QueryToSave = Omit<SavedQuery, "savedAt">

// save adds a saved query (id 0), or replaces the SQL of the one with the id.
// VALIDATION says the name is taken, NOT_FOUND that it was deleted.
export function save(query: QueryToSave): Promise<store.SavedQuery> {
  return call(() => Save({ ...query, savedAt: 0 }))
}

// search lists the saved queries of a connection whose name or SQL holds needle.
export function search(
  connectionUUID: string,
  needle: string,
): Promise<store.SavedQuery[]> {
  return call(() => Search(connectionUUID, needle))
}

// VALIDATION says the name is empty or taken, NOT_FOUND that it was deleted.
export function rename(id: number, name: string): Promise<void> {
  return call(() => Rename(id, name))
}

// remove deletes a saved query. The id of what it returns is 0 when it was gone.
export function remove(id: number): Promise<DeletedQuery> {
  return call(() => Delete(id))
}

// restore undoes remove. The id can be another one. VALIDATION says the name
// was taken meanwhile, NOT_FOUND that the connection was deleted.
export function restore(deleted: DeletedQuery): Promise<store.SavedQuery> {
  return call(() => Restore(deleted))
}
