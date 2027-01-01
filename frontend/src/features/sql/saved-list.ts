import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { saved, type SavedQuery } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { useSaveStore } from "./save-query"
import { useTabsStore } from "./tabs-store"

// The saved queries of a connection whose name or SQL holds a text, for the
// palette and the sidebar. They are read anew when one of them changes.
export function useSaved(
  connection: string | null,
  needle: string,
  wanted = true,
) {
  const changes = useSaveStore((s) => s.changes)
  return useQuery({
    queryKey: queryKeys.saved(connection, needle, changes),
    queryFn: () => saved.search(connection ?? "", needle),
    enabled: wanted && connection !== null,
    gcTime: 0,
    placeholderData: keepPreviousData,
    meta: { silent: true },
  })
}

// Opens a saved query in a tab of its own, without running it, or goes to the
// tab that has it: two would overwrite each other.
export function openSaved(entry: SavedQuery) {
  const { tabs, setActive, openTab } = useTabsStore.getState()
  const open = tabs.find((t) => t.kind === "query" && t.savedId === entry.id)
  if (open) return setActive(open.id)
  openTab({
    connectionId: entry.connectionId,
    database: "",
    queryText: entry.sql,
    title: entry.name,
    savedId: entry.id,
  })
}
