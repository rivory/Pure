import type { ResultSet } from "@/api"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Skeleton } from "@/shared/ui/skeleton"
import { PAGE_ROWS } from "../run-controller"
import type { PageState } from "../session-store"

const text = strings.sql

// After this many loaded rows the plain table gets slow (the real grid is S4).
export const SLOW_TABLE_ROWS = 5000

// Under the rows: the truncated banner, the rows being loaded, Load more, and
// what to do when the server no longer has the rest.
export function RowsFooter({
  set,
  page,
  loaded,
  disabled,
  onLoadMore,
}: {
  set: ResultSet
  page: PageState | undefined
  // How many rows are in the table now.
  loaded: number
  disabled: boolean
  onLoadMore: () => void
}) {
  const more = loaded < set.rowCount
  return (
    <div className="flex flex-none flex-col">
      {page?.loading && (
        <div
          role="status"
          className="flex flex-col gap-2 border-t border-ps-line px-4 py-2"
        >
          <span className="text-xs text-ps-muted">
            {text.loadingRows(
              loaded + 1,
              Math.min(loaded + PAGE_ROWS, set.rowCount),
            )}
          </span>
          <Skeleton className="h-3 w-[96%]" />
          <Skeleton className="h-3 w-[88%]" />
        </div>
      )}
      {more && !page?.loading && !page?.evicted && (
        <div className="flex items-center gap-3 border-t border-ps-line px-4 py-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={onLoadMore}
          >
            {text.loadMore}
          </Button>
          {loaded >= SLOW_TABLE_ROWS && (
            <span className="text-xs text-ps-muted">{text.slowTable}</span>
          )}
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
