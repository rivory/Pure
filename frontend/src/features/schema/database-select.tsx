import { useConnections } from "@/features/connections/queries"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnectionStore } from "@/features/connections/store"
import { useSessionStore } from "@/features/sql/session-store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { strings } from "@/shared/strings"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
import { useDatabaseNames } from "./queries"
import { useActiveDatabase } from "./use-active-database"

// The database of a server the tree shows, and the new tabs open on. A tab runs
// on one database for its whole life, so picking another one does not change a
// tab: it focuses an empty tab already on that database, or opens one.
export function pickDatabase(database: string): void {
  const { tabs, setActive, openTab } = useTabsStore.getState()
  const runs = useSessionStore.getState().runs
  const connectionId = useConnectionStore.getState().activeKey ?? undefined
  const empty = tabs.find(
    (t) =>
      t.kind === "query" &&
      (t.connectionId ?? connectionId) === connectionId &&
      t.database === database &&
      t.queryText.trim() === "" &&
      !runs[t.id]?.sessionId &&
      (runs[t.id]?.phase ?? "idle") === "idle",
  )
  if (empty) setActive(empty.id)
  else openTab({ database, connectionId })
}

export function DatabaseSelect() {
  const activeKey = useConnectionStore((s) => s.activeKey)
  const { data: connections } = useConnections()
  const { data: names } = useDatabaseNames()
  const active = useActiveDatabase()

  // "" is the connection's own database, which the server calls by its name.
  const own =
    connections?.find((c) => connectionKey(c) === activeKey)?.database ||
    "postgres"
  const value = active || own
  const options = names?.includes(value) ? names : [value, ...(names ?? [])]

  return (
    <Select
      value={value}
      onValueChange={(name) => pickDatabase(name === own ? "" : name)}
    >
      <SelectTrigger
        aria-label={strings.schema.databaseLabel}
        className="h-8 text-sm"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((name) => (
          <SelectItem key={name} value={name}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
