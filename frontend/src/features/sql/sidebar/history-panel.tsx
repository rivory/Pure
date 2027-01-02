import { memo, useEffect } from "react"
import type { PastRun } from "@/api"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { oneLine, openRun, runNote, useAllRuns } from "../past-runs"
import { ListPanel, RowButton, useRowFocus } from "./list-panel"

const text = strings.sql.history

// How near its end the list is when the next page is read, in pixels.
const AHEAD = 600

// What was run on a connection, the newest first. Opening a run starts a new tab
// and runs nothing.
export function HistoryPanel({
  connection,
  search,
  onSearch,
}: {
  connection: string
  search: string
  onSearch: (search: string) => void
}) {
  const needle = search.trim()
  const list = useAllRuns(connection, needle)
  const { data, hasNextPage, isFetching, isError, fetchNextPage } = list
  const runs = data?.pages.flat() ?? []
  const { listRef, current, setLast } = useRowFocus(runs.map((r) => r.id))

  function readAhead() {
    const box = listRef.current?.parentElement
    if (!box || !hasNextPage || isFetching || isError) return
    if (box.scrollHeight - box.scrollTop - box.clientHeight < AHEAD) {
      void fetchNextPage()
    }
  }
  // Also when a page came and the list is still too short to scroll.
  useEffect(readAhead)

  return (
    <ListPanel
      search={search}
      onSearch={onSearch}
      searchLabel={text.search}
      listLabel={text.list}
      hint={text.hint}
      listRef={listRef}
      onScroll={readAhead}
      message={
        isError && !data
          ? { text: text.loadFailed, failed: true }
          : data && runs.length === 0
            ? { text: needle ? text.noMatch : text.empty }
            : null
      }
    >
      {runs.map((run) => (
        <RunRow
          key={run.id}
          run={run}
          reachable={run.id === current}
          onFocus={setLast}
        />
      ))}
    </ListPanel>
  )
}

// Kept as it is while others come: there can be a thousand. The browser skips
// those out of sight.
const RunRow = memo(function RunRow({
  run,
  reachable,
  onFocus,
}: {
  run: PastRun
  reachable: boolean
  onFocus: (id: number) => void
}) {
  const sql = oneLine(run.sql)
  return (
    <li className="[contain-intrinsic-size:auto_2.75rem] [content-visibility:auto]">
      <RowButton
        id={run.id}
        title={sql}
        tabIndex={reachable ? 0 : -1}
        onFocus={() => onFocus(run.id)}
        onOpen={() => openRun(run)}
      >
        <span className="w-full truncate font-mono text-xs">{sql}</span>
        <span
          className={cn(
            "w-full truncate text-xs first-letter:uppercase",
            run.error ? "text-ps-err" : "text-ps-muted",
          )}
        >
          {runNote(run, true)}
        </span>
      </RowButton>
    </li>
  )
})
