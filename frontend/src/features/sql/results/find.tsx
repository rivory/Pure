import { useEffect, useMemo, useState } from "react"
import { ArrowDown, ArrowUp } from "lucide-react"
import { query, toAppError, type ResultSet } from "@/api"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { showPage } from "../run-controller"
import { useSessionStore } from "../session-store"
import type { Mark } from "./rows-table"

const text = strings.sql

// How long after the last key the search is made.
export const FIND_DELAY_MS = 200

export interface Find {
  needle: string
  setNeedle: (needle: string) => void
  // The matches of the needle, null until they are known.
  matches: { row: number; column: number }[] | null
  more: boolean
  // Which match is gone to, from 0.
  current: number
  error: string | null
  // Goes to the next match (1) or the one before (-1), round the ends.
  step: (by: 1 | -1) => void
  mark: (row: number, column: number) => Mark | undefined
}

// Shows the page a row is on.
function reveal(tabId: string, set: ResultSet, row: number) {
  const run = useSessionStore.getState().runs[tabId]
  if (!run) return
  const index = Math.floor(row / run.pageSize)
  if (index !== (run.pageIndex[set.id] ?? 0)) void showPage(tabId, set, index)
}

// The search of a result set, over every row kept, in the order on screen.
export function useFind(tabId: string, set: ResultSet | undefined): Find {
  const [needle, setNeedle] = useState("")
  const [found, setFound] = useState<{
    matches: { row: number; column: number }[]
    more: boolean
  } | null>(null)
  const [current, setCurrent] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const sort = useSessionStore((s) =>
    set ? s.runs[tabId]?.sort[set.id] : undefined,
  )

  useEffect(() => {
    setFound(null)
    setCurrent(0)
    setError(null)
    if (!set || !needle) return

    // An answer to an older search is dropped.
    let stale = false
    const timer = setTimeout(async () => {
      try {
        const result = await query.find(
          set.id,
          needle,
          sort?.column ?? -1,
          sort?.desc ?? false,
        )
        if (stale) return
        setFound(result)
        if (result.matches.length > 0) {
          reveal(tabId, set, result.matches[0].row)
        }
      } catch (e) {
        if (stale) return
        const failure = toAppError(e)
        setError(failure.code === "NOT_FOUND" ? text.evicted : failure.message)
      }
    }, FIND_DELAY_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
    // The set is told apart by its ID.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, set?.id, needle, sort?.column, sort?.desc])

  const matches = found?.matches ?? null
  const cells = useMemo(
    () => new Set(matches?.map((m) => `${m.row}:${m.column}`)),
    [matches],
  )

  const step = (by: 1 | -1) => {
    if (!set || !matches?.length) return
    const next = (current + by + matches.length) % matches.length
    setCurrent(next)
    reveal(tabId, set, matches[next].row)
  }

  const mark = (row: number, column: number): Mark | undefined => {
    if (!cells.has(`${row}:${column}`)) return undefined
    const at = matches?.[current]
    return at?.row === row && at.column === column ? "current" : "match"
  }

  return {
    needle,
    setNeedle,
    matches,
    more: found?.more ?? false,
    current,
    error,
    step,
    mark,
  }
}

// The box of the search: Enter goes to the next match, Shift+Enter back, Escape
// clears it.
export function FindBar({ find }: { find: Find }) {
  const { matches, needle } = find
  const status =
    find.error ??
    (!needle || !matches
      ? ""
      : matches.length === 0
        ? text.noMatches
        : text.findCount(find.current + 1, matches.length, find.more))

  return (
    <div className="ml-auto flex min-w-0 items-center gap-1">
      <span role="status" className="truncate pr-1 text-xs text-ps-muted">
        {status}
      </span>
      {!!matches?.length && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={text.findPrev}
            onClick={() => find.step(-1)}
          >
            <ArrowUp className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={text.findNext}
            onClick={() => find.step(1)}
          >
            <ArrowDown className="size-3.5" />
          </Button>
        </>
      )}
      <Input
        aria-label={text.findLabel}
        placeholder={text.find}
        value={needle}
        onChange={(e) => find.setNeedle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") find.step(e.shiftKey ? -1 : 1)
          else if (e.key === "Escape") find.setNeedle("")
          else return
          e.preventDefault()
        }}
        className="h-7 w-40 flex-none text-xs"
      />
    </div>
  )
}
