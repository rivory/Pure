import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { History } from "lucide-react"
import { history } from "@/api"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnections } from "@/features/connections/queries"
import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { queryKeys } from "@/shared/lib/query-keys"
import { strings } from "@/shared/strings"
import { CommandGroup, CommandItem } from "@/shared/ui/command"

const text = strings.palette

// The value of a history item: the palette shows them all, Go has searched.
export const HISTORY_VALUE = "history:"

type Entry = Awaited<ReturnType<typeof history.search>>[number]

// The connection the palette searches: that of the active tab, or else the
// selected one.
export function useSearchConnection(): string | null {
  const { data: connections } = useConnections()
  const selected = useConnectionStore((s) => s.activeKey)
  const own = useTabsStore((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId)
    return tab?.kind === "query" ? tab.connectionId : undefined
  })
  return connections?.some((c) => connectionKey(c) === own)
    ? (own ?? null)
    : selected
}

// What was run on that connection. `none` says there is nothing to list, so
// that commands can be offered.
export function useHistory(needle: string, wanted: boolean) {
  const connection = useSearchConnection()
  const enabled = wanted && connection !== null
  const { data, isError } = useQuery({
    queryKey: queryKeys.history(connection, needle),
    queryFn: () => history.search(connection ?? "", needle),
    enabled,
    // Read anew every time the palette opens.
    gcTime: 0,
    placeholderData: keepPreviousData,
    meta: { silent: true },
  })
  const entries = enabled ? (data ?? []) : []

  return {
    connection,
    entries,
    none: !enabled || isError || data?.length === 0,
  }
}

function when(startedAt: number): string {
  const date = new Date(startedAt)
  const time = date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  })
  return date.toDateString() === new Date().toDateString()
    ? text.today(time)
    : `${date.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`
}

export function HistoryGroup({
  entries,
  onOpen,
}: {
  entries: Entry[]
  onOpen: (entry: Entry) => void
}) {
  return (
    <CommandGroup heading={text.history}>
      {entries.map((entry) => (
        <CommandItem
          key={entry.id}
          value={HISTORY_VALUE + entry.id}
          onSelect={() => onOpen(entry)}
        >
          <History aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate font-mono text-xs">
            {entry.sql.replace(/\s+/g, " ").trim()}
          </span>
          <span className="shrink-0 text-xs text-ps-muted">
            {when(entry.startedAt)},{" "}
            {entry.error ? text.failed : text.rows(entry.rows)}
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}
