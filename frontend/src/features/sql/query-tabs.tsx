import * as Tabs from "@radix-ui/react-tabs"
import { QueryPane } from "@/features/sql/query-pane"
import { RestoredBanner } from "@/features/sql/restored-banner"
import { useConnections } from "@/features/connections/queries"
import { connectionKey } from "@/features/connections/connection-key"
import { closeTabSession } from "@/features/sql/run-controller"
import { useSessionStore } from "@/features/sql/session-store"
import { TxCloseDialog } from "@/features/sql/tx-close-dialog"
import { useTabsStore, type Tab } from "@/features/sql/tabs-store"
import { useState } from "react"
import { Plus, X } from "lucide-react"
import { Button } from "@/shared/ui/button"
import { assertNever } from "@/shared/lib/assert-never"
import { strings } from "@/shared/strings"
import type { model } from "@/api"

interface QueryTabsProps {
  selectedConnection?: model.Connection
}

export function QueryTabs({ selectedConnection }: QueryTabsProps) {
  const tabs = useTabsStore((s) => s.tabs)
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const setActive = useTabsStore((s) => s.setActive)
  const addTab = useTabsStore((s) => s.addTab)
  const closeTab = useTabsStore((s) => s.closeTab)
  const runs = useSessionStore((s) => s.runs)
  const { data: connections } = useConnections()
  // The tab the user is asked about: it has a transaction that is not finished.
  const [closing, setClosing] = useState<Tab | null>(null)

  // Closing a tab ends its session; a transaction in it is rolled back, so the
  // user is asked first.
  function requestClose(tab: Tab) {
    if (runs[tab.id]?.txStatus && runs[tab.id].txStatus !== "idle") {
      setClosing(tab)
      return
    }
    finishClose(tab)
  }
  function finishClose(tab: Tab) {
    setClosing(null)
    closeTab(tab.id)
    void closeTabSession(tab.id)
  }
  const connectionName = (tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId)
    const key =
      runs[tabId]?.connectionKey ??
      (tab?.kind === "query" ? tab.connectionId : null)
    if (!key) return null
    return connections?.find((c) => connectionKey(c) === key)?.name ?? null
  }

  return (
    <Tabs.Root
      value={activeTabId}
      onValueChange={setActive}
      className="flex h-full min-h-0 flex-col"
    >
      <RestoredBanner />
      <div className="flex items-center border-b">
        <Tabs.List className="flex-1 flex overflow-x-auto whitespace-nowrap scrollbar-none">
          {tabs.map((tab) => (
            // The close button sits next to the tab, not inside it: a button
            // cannot hold another one.
            <div
              key={tab.id}
              role="presentation"
              className="group flex items-center border-b-2 border-transparent pr-1 has-data-[state=active]:border-ps-link"
            >
              <Tabs.Trigger
                value={tab.id}
                className="px-3 py-2 text-ps-text2 transition-colors hover:text-ps-text data-[state=active]:text-ps-text"
              >
                {tab.title}
                {connectionName(tab.id) && (
                  <span className="ml-2 text-xs text-ps-muted">
                    {strings.sql.connectionLabel(connectionName(tab.id) ?? "")}
                  </span>
                )}
              </Tabs.Trigger>
              {tabs.length > 1 && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={strings.sql.closeTab(tab.title)}
                  className="size-6 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                  onClick={() => requestClose(tab)}
                >
                  <X className="h-3 w-3" />
                </Button>
              )}
            </div>
          ))}
        </Tabs.List>
        <Button
          variant="ghost"
          size="sm"
          className="mx-2"
          aria-label={strings.commands.newTab.title}
          onClick={addTab}
        >
          <Plus className="h-4 w-4" />
        </Button>
      </div>

      {tabs.map((tab) => (
        <Tabs.Content key={tab.id} value={tab.id} className="min-h-0 flex-1">
          <TabView tab={tab} selectedConnection={selectedConnection} />
        </Tabs.Content>
      ))}
      <TxCloseDialog
        tabTitle={closing?.title ?? null}
        onKeep={() => setClosing(null)}
        onRollback={() => closing && finishClose(closing)}
      />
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
        <QueryPane selectedConnection={selectedConnection} tabId={tab.id} />
      )
    case "table":
      // Nothing opens a table tab yet: its view comes with the table stages.
      return null
    default:
      return assertNever(tab)
  }
}
