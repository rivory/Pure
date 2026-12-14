import { ArrowUpDown, X } from "lucide-react"
import { toast } from "sonner"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"

const text = strings.sql

// Sorting happens here and not in the query, which someone should be told once.
// The notice stays until it is answered or closed, and comes back at the next
// sort until "don't show again" is chosen.

export const SEEN_KEY = "sortNoticeSeen"

export function SortNotice({ onClose }: { onClose: () => void }) {
  const never = () => {
    localStorage.setItem(SEEN_KEY, "1")
    onClose()
  }
  return (
    // As wide as the place sonner gives a toast, to sit in the middle of it.
    <div className="flex w-[var(--width)] justify-center">
      <div className="flex w-max flex-none items-center gap-2 rounded-xl border border-ps-line bg-ps-card py-1.5 pl-3 pr-1.5 text-sm text-ps-text shadow-lg">
        <ArrowUpDown aria-hidden className="size-3.5 text-ps-link" />
        <span className="mr-2">{text.sortedHere}</span>
        <Button
          type="button"
          variant="ghost"
          className="h-7 px-2 text-xs text-ps-text2"
          onClick={never}
        >
          {text.dontShowAgain}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 text-ps-muted"
          aria-label={text.closeNotice}
          onClick={onClose}
        >
          <X className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}

export function showSortNotice(): void {
  if (localStorage.getItem(SEEN_KEY)) return
  toast.custom((id) => <SortNotice onClose={() => toast.dismiss(id)} />, {
    // One notice, however many sorts.
    id: "sort-notice",
    position: "top-center",
    duration: Infinity,
  })
}
