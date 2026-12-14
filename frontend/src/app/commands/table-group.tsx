import { useMemo } from "react"
import { useSnapshotFor } from "@/features/schema/queries"
import { RelationIcon } from "@/features/schema/relation-icon"
import { useTabsStore } from "@/features/sql/tabs-store"
import { strings } from "@/shared/strings"
import { CommandGroup, CommandItem } from "@/shared/ui/command"
import { findRelations, type FoundRelation } from "./find-relations"
import { useSearchConnection } from "./history-group"

export const TABLE_VALUE = "table:"

// The tables and views of the database of the active tab that a text is in.
export function useTables(needle: string, wanted: boolean) {
  const connection = useSearchConnection()
  const database = useTabsStore(
    (s) => s.tabs.find((t) => t.id === s.activeTabId)?.database ?? "",
  )
  const { data } = useSnapshotFor(wanted ? connection : null, database)
  const entries = useMemo(
    () => (wanted && data ? findRelations(data, needle) : []),
    [wanted, data, needle],
  )

  return { connection, database, entries }
}

export const tableValue = (t: FoundRelation) =>
  `${TABLE_VALUE}${t.schema}.${t.name}`

export function TableGroup({
  entries,
  onOpen,
}: {
  entries: FoundRelation[]
  onOpen: (entry: FoundRelation) => void
}) {
  return (
    <CommandGroup heading={strings.palette.tables}>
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
