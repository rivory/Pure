import { useMemo } from "react"
import { useSnapshotFor } from "@/features/schema/queries"
import { RelationIcon } from "@/features/schema/relation-icon"
import { useShownSchema } from "@/features/schema/use-shown-schema"
import { useTabsStore } from "@/features/sql/tabs-store"
import { strings } from "@/shared/strings"
import { CommandGroup, CommandItem } from "@/shared/ui/command"
import { findRelations, type FoundRelation } from "./find-relations"
import { useSearchConnection } from "./history-group"

export const TABLE_VALUE = "table:"

// How many are listed before anything is typed: the saved queries and the
// history must stay in sight.
const UNASKED = 6

// The tables and views of the database of the active tab that a text is in.
export function useTables(needle: string, wanted: boolean) {
  const connection = useSearchConnection()
  const database = useTabsStore(
    (s) => s.tabs.find((t) => t.id === s.activeTabId)?.database ?? "",
  )
  const { data } = useSnapshotFor(wanted ? connection : null, database)
  const first = useShownSchema(connection, database, data)
  const found = useMemo(
    () =>
      wanted && data
        ? findRelations(data, needle, needle ? 20 : UNASKED + 1, first)
        : [],
    [wanted, data, needle, first],
  )
  const more = !needle && found.length > UNASKED

  return {
    connection,
    database,
    entries: more ? found.slice(0, UNASKED) : found,
    more,
  }
}

export const tableValue = (t: FoundRelation) =>
  `${TABLE_VALUE}${t.schema}.${t.name}`

export function TableGroup({
  entries,
  more,
  onOpen,
}: {
  entries: FoundRelation[]
  more: boolean
  onOpen: (entry: FoundRelation) => void
}) {
  return (
    <CommandGroup
      heading={
        more
          ? strings.palette.shortened(strings.palette.tables)
          : strings.palette.tables
      }
    >
      {entries.map((entry) => (
        <CommandItem
          key={tableValue(entry)}
          value={tableValue(entry)}
          onSelect={() => onOpen(entry)}
        >
          <RelationIcon kind={entry.kind} />
          <span className="min-w-0 flex-1 truncate font-mono text-xs">
            {entry.schema}.{entry.name}
          </span>
          {entry.column && (
            <span className="shrink-0 text-xs text-ps-muted">
              {strings.palette.column(entry.column)}
            </span>
          )}
        </CommandItem>
      ))}
    </CommandGroup>
  )
}
