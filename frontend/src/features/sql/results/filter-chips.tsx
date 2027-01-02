import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { X } from "lucide-react"
import { query } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { useFilterReason, type RowFilter } from "../filter-rows"

const text = strings.sql.filter

// The conditions of the query that ran, each with a button that takes it away.
// They are read from its SQL, so those written by hand are there too.
export function FilterChips({
  sql,
  filter,
}: {
  sql: string
  filter: RowFilter
}) {
  const { data: conditions, isPlaceholderData } = useQuery({
    queryKey: queryKeys.conditions(sql),
    queryFn: () => query.conditions(sql),
    staleTime: Infinity,
    // Those of the run before stay until the new ones are read.
    placeholderData: keepPreviousData,
    meta: { silent: true },
  })
  // Without conditions nothing here follows the text of the editor.
  if (!conditions?.length) return null
  return (
    <Chips
      conditions={conditions}
      filter={filter}
      outdated={isPlaceholderData}
    />
  )
}

function Chips({
  conditions,
  filter,
  outdated,
}: {
  conditions: string[]
  filter: RowFilter
  // They are of the run before.
  outdated: boolean
}) {
  const reason = useFilterReason(filter.tabId)
  const disabled = reason !== null || outdated
  return (
    <div
      role="group"
      aria-label={text.label}
      title={reason ?? undefined}
      // Room above it where no header is.
      className="flex max-h-20 flex-none flex-wrap items-center gap-1.5 overflow-auto px-4 pb-2 first:pt-3"
    >
      {conditions.map((condition, i) => (
        <span
          key={i}
          className="inline-flex h-6 max-w-80 items-center gap-0.5 rounded-full border border-ps-line pl-2.5 pr-0.5 font-mono text-xs text-ps-text2"
        >
          <span className="truncate" title={condition}>
            {condition}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-5 flex-none rounded-full text-ps-muted"
            aria-label={text.remove(condition)}
            disabled={disabled}
            onClick={() => filter.change({ kind: "remove", condition: i })}
          >
            <X className="size-3" />
          </Button>
        </span>
      ))}
      {conditions.length > 1 && (
        <Button
          type="button"
          variant="ghost"
          className="h-6 px-2 text-xs text-ps-text2"
          disabled={disabled}
          onClick={() => filter.change({ kind: "clear" })}
        >
          {text.clear}
        </Button>
      )}
    </div>
  )
}
