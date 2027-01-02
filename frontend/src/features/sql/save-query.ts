import { create } from "zustand"
import {
  saved,
  toAppError,
  type DeletedQuery,
  type QueryToSave,
  type SavedQuery,
} from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { strings } from "@/shared/strings"
import {
  toastError,
  toastInfo,
  toastRetry,
  toastSuccess,
  toastUndo,
} from "@/shared/toast"
import { useTabsStore } from "./tabs-store"

const text = strings.sql.saved

interface SaveState {
  // The query that waits for a name in the dialog.
  naming: (QueryToSave & { tabId: string }) | null
  // The saved query the user is asked about before it is deleted.
  deleting: SavedQuery | null
  // How many times the saved queries changed (see queryKeys.saved).
  changes: number
}

export const useSaveStore = create<SaveState>(() => ({
  naming: null,
  deleting: null,
  changes: 0,
}))

// Writes a saved query and ties the tab to it.
export async function store(tabId: string, query: QueryToSave) {
  const written = await saved.save(query)
  useTabsStore.getState().setSaved(tabId, written.id, written.name)
  changed()
  toastSuccess(text.saved(written.name))
}

// Save, or Save As with `asNew`: a tab that came from a saved query writes back
// to it, any other is asked for a name.
export async function saveTab(asNew = false) {
  const { tabs, activeTabId } = useTabsStore.getState()
  const tab = tabs.find((t) => t.id === activeTabId)
  if (tab?.kind !== "query") return
  if (tab.queryText.trim() === "") {
    toastInfo(text.nothing)
    return
  }
  const connectionId =
    tab.connectionId ?? useConnectionStore.getState().activeKey
  if (!connectionId) {
    toastInfo(text.noConnection)
    return
  }
  const query = { id: 0, connectionId, name: "", sql: tab.queryText }

  if (tab.savedId && !asNew) {
    try {
      await store(tab.id, { ...query, id: tab.savedId, name: tab.title })
      return
    } catch (e) {
      // Deleted meanwhile: it is saved anew, under a name.
      if (toAppError(e).code !== "NOT_FOUND") {
        toastError(e, text.failed)
        return
      }
    }
  }
  useSaveStore.setState({ naming: { ...query, tabId: tab.id } })
}

// An open list of the saved queries is out of date.
const changed = () =>
  useSaveStore.setState(({ changes }) => ({ changes: changes + 1 }))

// Gives a saved query another name, and its tabs too. It rejects when the name
// cannot be used.
export async function renameSaved(query: SavedQuery, name: string) {
  const title = name.trim()
  if (title === query.name) return
  await saved.rename(query.id, title)
  useTabsStore.getState().renameSaved(query.id, title)
  changed()
  toastUndo(text.renamed(title), () => {
    void renameBack({ ...query, name: title }, query.name)
  })
}

async function renameBack(query: SavedQuery, name: string) {
  try {
    await renameSaved(query, name)
  } catch (e) {
    toastError(e, text.renameFailed)
  }
}

export async function deleteSaved(query: SavedQuery) {
  useSaveStore.setState({ deleting: null })
  try {
    const deletion = await saved.remove(query.id)
    useTabsStore.getState().forgetSaved(query.id, deletion)
    changed()
    // Nothing to bring back when it was gone already.
    if (deletion.query.id) {
      toastUndo(text.deleted(deletion.query.name), () => {
        void restoreSaved(deletion)
      })
    }
  } catch (e) {
    toastError(e, text.deleteFailed)
  }
}

async function restoreSaved(deletion: DeletedQuery) {
  const { name } = deletion.query
  try {
    const query = await saved.restore(deletion)
    useTabsStore.getState().restoreSaved(deletion, query.id, query.name)
    changed()
    toastSuccess(text.restored(name))
  } catch (e) {
    const title = text.restoreFailed(name)
    // Without its connection there is nowhere to put it.
    if (toAppError(e).code === "NOT_FOUND") toastError(e, title)
    // This toast holds the only copy of the query.
    else toastRetry(e, title, () => void restoreSaved(deletion))
  }
}
