import { closeTabSession } from "./run-controller"
import { useSessionStore } from "./session-store"
import { stagedCount, useStagedStore } from "./results/staged-store"
import { useTabsStore } from "./tabs-store"

// Closing a tab ends its session, which rolls back a transaction left open, so
// the user is asked first (see TxCloseDialog), as about changes staged and not
// applied (see DiscardDialog). The last tab stays open.

export function closeNow(tabId: string): void {
  useTabsStore.getState().closeTab(tabId)
  void closeTabSession(tabId)
}

export function requestCloseTab(tabId: string): void {
  const { tabs, askClose } = useTabsStore.getState()
  if (tabs.length === 1) return
  if (stagedCount(tabId) > 0) {
    // Then a transaction left open is asked about.
    useStagedStore.getState().ask({ tabId, then: () => requestCloseTab(tabId) })
    return
  }
  const status = useSessionStore.getState().runs[tabId]?.txStatus
  if (status && status !== "idle") askClose(tabId)
  else closeNow(tabId)
}
