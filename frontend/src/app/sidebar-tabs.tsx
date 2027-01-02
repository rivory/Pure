import * as Tabs from "@radix-ui/react-tabs"
import { useState } from "react"
import { useUiStore, type SidebarTab } from "@/app/ui-store"
import { useConnectionStore } from "@/features/connections/store"
import { SchemaPanel } from "@/features/schema/schema-panel"
import { HistoryPanel } from "@/features/sql/sidebar/history-panel"
import { SavedPanel } from "@/features/sql/sidebar/saved-panel"
import { strings } from "@/shared/strings"

const text = strings.app.sidebarTabs
const names: SidebarTab[] = ["schema", "saved", "history"]

// What the sidebar lists for the connection above it: its tables, its saved
// queries or its past runs.
export function SidebarTabs() {
  const connection = useConnectionStore((s) => s.activeKey)
  const tab = useUiStore((s) => s.sidebarTab)
  const setTab = useUiStore((s) => s.setSidebarTab)
  // Kept while another tab is shown, as the filter of the tree is.
  const [savedSearch, setSavedSearch] = useState("")
  const [historySearch, setHistorySearch] = useState("")

  // It says to add a connection.
  if (connection === null) return <SchemaPanel />

  return (
    <Tabs.Root
      value={tab}
      onValueChange={(value) => setTab(value as SidebarTab)}
      className="flex min-h-0 flex-1 flex-col group-data-[collapsible=icon]:hidden"
    >
      <Tabs.List
        aria-label={text.label}
        className="mx-2 grid h-8 flex-none grid-cols-3 gap-0.5 rounded-lg border border-ps-line p-0.5"
      >
        {names.map((name) => (
          <Tabs.Trigger
            key={name}
            value={name}
            className="rounded-md text-sm text-ps-text2 outline-none transition-colors hover:text-ps-text focus-visible:ring-2 focus-visible:ring-ps-link data-[state=active]:bg-ps-raise data-[state=active]:text-ps-text"
          >
            {text[name]}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <div className="relative min-h-0 flex-1">
        {/* The tree stays, at its size and only invisible: it keeps its scroll,
            its open tables and the row that had the focus. */}
        <Tabs.Content
          value="schema"
          forceMount
          tabIndex={-1}
          className="absolute inset-0 flex flex-col outline-none"
          style={{ visibility: tab === "schema" ? undefined : "hidden" }}
        >
          <SchemaPanel />
        </Tabs.Content>
        {/* A new list for another connection: nothing of the last one shows, not
            even for a moment. */}
        <Tabs.Content
          value="saved"
          tabIndex={-1}
          className="absolute inset-0 flex flex-col outline-none"
        >
          <SavedPanel
            key={connection}
            connection={connection}
            search={savedSearch}
            onSearch={setSavedSearch}
          />
        </Tabs.Content>
        <Tabs.Content
          value="history"
          tabIndex={-1}
          className="absolute inset-0 flex flex-col outline-none"
        >
          <HistoryPanel
            key={connection}
            connection={connection}
            search={historySearch}
            onSearch={setHistorySearch}
          />
        </Tabs.Content>
      </div>
    </Tabs.Root>
  )
}
