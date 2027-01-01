import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Bookmark, Trash2 } from "lucide-react"
import { saved, type SavedQuery } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { strings } from "@/shared/strings"
import { CommandGroup, CommandItem } from "@/shared/ui/command"
import { useSearchConnection } from "./history-group"

export const SAVED_VALUE = "saved:"

export function useSaved(needle: string, wanted: boolean) {
  const connection = useSearchConnection()
  const enabled = wanted && connection !== null
  const { data, isError } = useQuery({
    queryKey: queryKeys.saved(connection, needle),
    queryFn: () => saved.search(connection ?? "", needle),
    enabled,
    gcTime: 0,
    placeholderData: keepPreviousData,
    meta: { silent: true },
  })

  return {
    entries: enabled ? (data ?? []) : [],
    none: !enabled || isError || data?.length === 0,
  }
}

export function SavedGroup({
  entries,
  more,
  onOpen,
  onDelete,
}: {
  entries: SavedQuery[]
  more: boolean
  onOpen: (entry: SavedQuery) => void
  onDelete: (entry: SavedQuery) => void
}) {
  return (
    <CommandGroup
      heading={
        more
          ? strings.palette.shortened(strings.palette.saved)
          : strings.palette.saved
      }
    >
      {entries.map((entry) => (
        <CommandItem
          key={entry.id}
          value={SAVED_VALUE + entry.id}
          onSelect={() => onOpen(entry)}
        >
          <Bookmark aria-hidden="true" />
          <span className="shrink-0">{entry.name}</span>
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-ps-muted">
            {entry.sql.replace(/\s+/g, " ").trim()}
          </span>
          <button
            type="button"
            aria-label={strings.sql.saved.deleteLabel(entry.name)}
            className="shrink-0 rounded p-0.5 text-ps-muted hover:text-ps-err"
            onClick={(e) => {
              e.stopPropagation() // and do not open it
              onDelete(entry)
            }}
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
          </button>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}
