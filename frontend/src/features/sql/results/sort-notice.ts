import { toast } from "sonner"
import { strings } from "@/shared/strings"

// Sorting happens here and not in the query, which someone should be told once.
// The notice stays until it is answered or closed, and comes back at the next
// sort until "don't show again" is chosen.

export const SEEN_KEY = "sortNoticeSeen"

export function showSortNotice(): void {
  if (localStorage.getItem(SEEN_KEY)) return
  toast.info(strings.sql.sortedHere, {
    // One notice, however many sorts.
    id: "sort-notice",
    position: "top-center",
    duration: Infinity,
    action: {
      label: strings.sql.dontShowAgain,
      onClick: () => localStorage.setItem(SEEN_KEY, "1"),
    },
  })
}
