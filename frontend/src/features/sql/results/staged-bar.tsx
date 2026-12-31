import { isMac } from "@/shared/lib/platform"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Kbd } from "@/shared/ui/kbd"
import { openReview } from "../apply-controller"
import { countRows, useStagedStore } from "./staged-store"

const text = strings.editing

// Under the rows while changes to them wait to be reviewed.
export function StagedBar({ tabId, setId }: { tabId: string; setId: string }) {
  const rows = useStagedStore((s) => s.sets[setId]?.rows)
  const count = countRows(rows)
  if (count === 0) return null

  return (
    // A long plan scrolls with the pane, and the bar must stay in sight.
    <div className="sticky bottom-0 flex flex-none items-center gap-3 border-t border-ps-warn bg-ps-card px-4 py-2">
      <span role="status" className="font-medium text-ps-warn">
        {text.staged(count)}
      </span>
      <span className="text-xs text-ps-muted">{text.stagedHint}</span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="ml-auto"
        onClick={() => useStagedStore.getState().discard(setId)}
      >
        {text.discard}
      </Button>
      <Button
        type="button"
        size="sm"
        className="bg-ps-warn text-ps-onwarn hover:bg-ps-warn/90"
        onClick={() => void openReview(tabId, setId)}
      >
        {text.review}
        <Kbd className="border-current text-current">
          {isMac ? text.reviewKeyMac : text.reviewKeyOther}
        </Kbd>
      </Button>
    </div>
  )
}
