import { strings } from "@/shared/strings"
import { ConfirmDialog } from "@/shared/ui/confirm-dialog"
import { discardTab, stagedCount, useStagedStore } from "./results/staged-store"

const text = strings.editing

// Asks before a run or the closing of a tab throws away changes that were staged
// and not applied.
export function DiscardDialog() {
  const asking = useStagedStore((s) => s.asking)
  const ask = useStagedStore((s) => s.ask)

  return (
    <ConfirmDialog
      open={asking !== null}
      title={text.discardTitle(asking ? stagedCount(asking.tabId) : 0)}
      description={text.discardBody}
      cancel={text.discardKeep}
      confirm={text.discardConfirm}
      onCancel={() => ask(null)}
      onConfirm={() => {
        if (!asking) return
        ask(null)
        discardTab(asking.tabId)
        asking.then()
      }}
    />
  )
}
