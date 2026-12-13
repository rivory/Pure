import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { useTabsStore } from "./tabs-store"

// Says that the tabs on screen are those of the last session. It goes when the
// user chooses, or at the first run.
export function RestoredBanner() {
  const restored = useTabsStore((s) => s.restored)
  if (!restored) return null

  const { dismissRestored, startFresh } = useTabsStore.getState()
  const text = strings.sql

  return (
    <div
      role="status"
      className="flex flex-none items-center gap-2 border-b border-ps-line bg-ps-card px-4 py-2"
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {text.restoredTitle(restored.count)}
        </p>
        <p className="text-xs text-ps-muted">
          {text.restoredBody}
          {restored.txOpen && ` ${text.restoredTx}`}
        </p>
      </div>
      <Button type="button" variant="ghost" size="sm" onClick={startFresh}>
        {text.startFresh}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={dismissRestored}
      >
        {text.keepTabs}
      </Button>
    </div>
  )
}
