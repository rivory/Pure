import type { ResultSet } from "@/api"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Skeleton } from "@/shared/ui/skeleton"
import { PAGE_SIZES } from "../run-controller"
import type { PageState } from "../session-store"

const text = strings.sql

// Under the rows: the page controls, the page being loaded, what to do when the
// server no longer has the rows, and the truncated banner.
export function RowsFooter({
  set,
  page,
  index,
  size,
  disabled,
  onPage,
  onSize,
}: {
  set: ResultSet
  // The page being asked of the server, if the page on screen is not among the
  // first rows.
  page: PageState | undefined
  index: number
  size: number
  disabled: boolean
  onPage: (index: number) => void
  onSize: (size: number) => void
}) {
  const start = index * size
  const end = Math.min(start + size, set.rowCount)
  const busy = disabled || page?.loading === true
  // The smallest page size: a result that fits in one page needs no controls.
  const paged = set.rowCount > PAGE_SIZES[0]

  return (
    <div className="flex flex-none flex-col">
      {page?.loading && (
        <div
          role="status"
          className="flex flex-col gap-2 border-t border-ps-line px-4 py-2"
        >
          <span className="text-xs text-ps-muted">
            {text.loadingRows(start + 1, end)}
          </span>
          <Skeleton className="h-3 w-[96%]" />
          <Skeleton className="h-3 w-[88%]" />
        </div>
      )}
      {page?.evicted && (
        <div
          role="status"
          className="border-t border-ps-line px-4 py-2 text-xs text-ps-muted"
        >
          {text.evicted}
        </div>
      )}
      {page?.error && (
        <div
          role="alert"
          className="border-t border-ps-line px-4 py-2 text-xs text-ps-err"
        >
          {text.pageError(page.error)}
        </div>
      )}
      {paged && (
        <div className="flex items-center gap-3 border-t border-ps-line px-4 py-2 text-xs text-ps-text2">
          <label className="flex flex-row items-center gap-2">
            {text.pageSizeLabel}
            <select
              value={size}
              disabled={disabled}
              onChange={(e) => onSize(Number(e.target.value))}
              className="h-7 rounded-md border border-ps-line bg-ps-bg px-2 text-ps-text"
            >
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <span className="ml-auto tabular-nums">
            {text.pageRange(start + 1, end, set.rowCount)}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={text.previousPage}
            disabled={busy || index === 0}
            onClick={() => onPage(index - 1)}
          >
            ‹
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={text.nextPage}
            disabled={busy || end >= set.rowCount}
            onClick={() => onPage(index + 1)}
          >
            ›
          </Button>
        </div>
      )}
      {set.truncated && (
        <div
          role="status"
          className="flex items-center gap-3 border-t border-ps-warn bg-ps-card px-4 py-2"
        >
          <span className="font-medium text-ps-warn">
            {set.truncatedBy === "memory"
              ? text.truncatedMemory(set.rowCount)
              : text.truncatedRows(set.rowCount)}
          </span>
          <span className="text-xs text-ps-muted">
            {set.truncatedBy === "memory"
              ? text.truncatedMemoryBody
              : text.truncatedRowsBody}
          </span>
        </div>
      )}
    </div>
  )
}
