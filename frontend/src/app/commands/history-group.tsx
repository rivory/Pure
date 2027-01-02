import { History } from "lucide-react"
import type { PastRun } from "@/api"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnections } from "@/features/connections/queries"
import { useConnectionStore } from "@/features/connections/store"
import { oneLine, runNote } from "@/features/sql/past-runs"
import { useTabsStore } from "@/features/sql/tabs-store"
import { strings } from "@/shared/strings"
import { CommandGroup, CommandItem } from "@/shared/ui/command"

const text = strings.palette

// The value of a history item: the palette shows them all, Go has searched.
export const HISTORY_VALUE = "history:"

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

export function HistoryGroup({
  entries,
  onOpen,
}: {
  entries: PastRun[]
  onOpen: (entry: PastRun) => void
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
            {oneLine(entry.sql)}
          </span>
          <span className="shrink-0 text-xs text-ps-muted">
            {runNote(entry)}
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  )
}
