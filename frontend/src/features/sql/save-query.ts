import { create } from "zustand"
import { saved, toAppError, type SavedQuery } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { strings } from "@/shared/strings"
import { toastError, toastInfo, toastSuccess } from "@/shared/toast"
import { useTabsStore } from "./tabs-store"

const text = strings.sql.saved

interface SaveState {
  // The query that waits for a name in the dialog.
  naming: (SavedQuery & { tabId: string }) | null
  // The saved query the user is asked about before it is deleted.
  deleting: SavedQuery | null
}

export const useSaveStore = create<SaveState>(() => ({
  naming: null,
  deleting: null,
}))

// Writes a saved query and ties the tab to it.
export async function store(tabId: string, query: SavedQuery) {
  const written = await saved.save(query)
  useTabsStore.getState().setSaved(tabId, written.id, written.name)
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

export async function deleteSaved(query: SavedQuery) {
  useSaveStore.setState({ deleting: null })
  try {
    await saved.remove(query.id)
    useTabsStore.getState().forgetSaved(query.id)
  } catch (e) {
    toastError(e, text.deleteFailed)
  }
}
