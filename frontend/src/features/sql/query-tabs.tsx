import * as Tabs from "@radix-ui/react-tabs"
import { QueryInterface } from "@/features/sql/query-interface"
import { useTabsStore, type Tab } from "@/features/sql/tabs-store"
import { Plus, X } from "lucide-react"
import { Button } from "@/shared/ui/button"
import { assertNever } from "@/shared/lib/assert-never"
import type { model } from "@/api"

// TODO: the table list and table info calls (ListTables, GetTableInfo) are
// disabled until the query engine is back: see loadTables and loadTableInfo in
// query-interface.tsx. They come back with the table views.
interface QueryTabsProps {
  selectedConnection?: model.Connection
}

export function QueryTabs({ selectedConnection }: QueryTabsProps) {
  const tabs = useTabsStore((s) => s.tabs)
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const setActive = useTabsStore((s) => s.setActive)
  const addTab = useTabsStore((s) => s.addTab)
  const closeTab = useTabsStore((s) => s.closeTab)

  return (
    <Tabs.Root value={activeTabId} onValueChange={setActive}>
      <div className="flex items-center border-b">
        <Tabs.List className="flex-1 flex overflow-x-auto whitespace-nowrap scrollbar-none">
          {tabs.map((tab) => (
            <Tabs.Trigger
              key={tab.id}
              value={tab.id}
              className="group relative"
            >
              <span className="dark:text-white">{tab.title}</span>
              {tabs.length > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100"
                  onClick={(e) => {
                    e.stopPropagation()
                    closeTab(tab.id)
                  }}
                >
                  <X className="h-3 w-3" />
                </Button>
              )}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Button variant="ghost" size="sm" className="mx-2" onClick={addTab}>
          <Plus className="h-4 w-4 dark:text-white" />
        </Button>
      </div>

      {tabs.map((tab) => (
        <Tabs.Content key={tab.id} value={tab.id}>
          <TabView tab={tab} selectedConnection={selectedConnection} />
        </Tabs.Content>
      ))}
    </Tabs.Root>
  )
}

// The view of one tab, chosen by its kind.
function TabView({
  tab,
  selectedConnection,
}: {
  tab: Tab
  selectedConnection?: model.Connection
}) {
  switch (tab.kind) {
    case "query":
      return (
        <QueryInterface
          selectedConnection={selectedConnection}
          tabId={tab.id}
        />
      )
    case "table":
      // Nothing opens a table tab yet: its view comes with the table stages.
      return null
    default:
      return assertNever(tab)
  }
}
