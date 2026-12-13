import { closeTabSession } from "./run-controller"
import { useSessionStore } from "./session-store"
import { useTabsStore } from "./tabs-store"

// Closing a tab ends its session, which rolls back a transaction left open, so
// the user is asked first (see TxCloseDialog). The last tab stays open.

export function closeNow(tabId: string): void {
  useTabsStore.getState().closeTab(tabId)
  void closeTabSession(tabId)
}

export function requestCloseTab(tabId: string): void {
  const { tabs, askClose } = useTabsStore.getState()
  if (tabs.length === 1) return
  const status = useSessionStore.getState().runs[tabId]?.txStatus
  if (status && status !== "idle") askClose(tabId)
  else closeNow(tabId)
}
