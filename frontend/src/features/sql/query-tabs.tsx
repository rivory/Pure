import * as Tabs from "@radix-ui/react-tabs"
import { QueryPane } from "@/features/sql/query-pane"
import { RestoredBanner } from "@/features/sql/restored-banner"
import { StructureView } from "@/features/structure/structure-view"
import { useConnections } from "@/features/connections/queries"
import { connectionKey } from "@/features/connections/connection-key"
import { DiscardDialog } from "@/features/sql/discard-dialog"
import { closeNow, requestCloseTab } from "@/features/sql/close-tab"
import { ExportProgressDialog } from "@/features/sql/results/export-progress"
import { useSessionStore } from "@/features/sql/session-store"
import { TxCloseDialog } from "@/features/sql/tx-close-dialog"
import { useTabsStore, type Tab } from "@/features/sql/tabs-store"
import { X } from "lucide-react"
import { formatShortcut } from "@/app/commands/shortcut"
import { Button } from "@/shared/ui/button"
import { Kbd } from "@/shared/ui/kbd"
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
  const closingTabId = useTabsStore((s) => s.closingTabId)
  const askClose = useTabsStore((s) => s.askClose)
  const runs = useSessionStore((s) => s.runs)
  const { data: connections } = useConnections()
  const closing = tabs.find((t) => t.id === closingTabId)
  // The connection of a tab, when it is not the one in the sidebar.
  const otherConnection = (tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId)
    const key = runs[tabId]?.connectionKey ?? tab?.connectionId
    if (!key) return null
    if (selectedConnection && connectionKey(selectedConnection) === key)
      return null
    return connections?.find((c) => connectionKey(c) === key)?.name ?? null
  }

  return (
    <Tabs.Root
      value={activeTabId}
      onValueChange={setActive}
      className="flex h-full min-h-0 flex-col"
    >
      <RestoredBanner />
      <div className="flex h-9 flex-none items-center border-b border-ps-line bg-ps-side">
        <Tabs.List className="flex min-w-0 overflow-x-auto whitespace-nowrap scrollbar-none">
          {tabs.map((tab) => {
            const elsewhere = otherConnection(tab.id)
            return (
              // The close button sits next to the tab, not inside it: a button
              // cannot hold another one.
              <div
                key={tab.id}
                role="presentation"
                className="flex h-9 flex-none items-center border-r border-ps-line transition-colors hover:bg-ps-raise has-[[role=tab]:focus-visible]:bg-ps-raise! has-data-[state=active]:bg-ps-bg has-data-[state=active]:shadow-[inset_0_-2px_0_var(--ps-link)]"
              >
                <Tabs.Trigger
                  value={tab.id}
                  // With the keyboard on it, the whole tab is raised (above).
                  className="h-9 pl-4 pr-1 text-ps-text2 outline-none focus-visible:text-ps-text data-[state=active]:text-ps-text"
                >
                  {tab.title}
                  {elsewhere && (
                    <span className="ml-2 text-xs text-ps-muted">
                      {strings.sql.connectionLabel(elsewhere)}
                    </span>
                  )}
                  {(runs[tab.id]?.txStatus ?? "idle") !== "idle" && (
                    <>
                      <i
                        aria-hidden
                        className="ml-1.5 inline-block size-2 rounded-full bg-ps-warn align-middle"
                      />
                      <span className="sr-only">
                        , {strings.sql.openTransaction}
                      </span>
                    </>
                  )}
                </Tabs.Trigger>
                <button
                  type="button"
                  aria-label={strings.sql.closeTab(tab.title)}
                  className="mr-2 flex size-5 flex-none items-center justify-center rounded-sm text-ps-muted outline-none hover:text-ps-text focus-visible:ring-2 focus-visible:ring-ps-link"
                  // The focus stays where it was, in the editor most often.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => requestCloseTab(tab.id)}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )
          })}
        </Tabs.List>
        <Button
          variant="ghost"
          size="sm"
          className="mx-2 h-7 flex-none gap-1.5 px-2 font-normal text-ps-text2"
          onClick={addTab}
        >
          {strings.sql.newTab}
          <Kbd aria-hidden>{formatShortcut({ key: "n" })}</Kbd>
        </Button>
      </div>

      {tabs.map((tab) => (
        <Tabs.Content key={tab.id} value={tab.id} className="min-h-0 flex-1">
          <TabView tab={tab} selectedConnection={selectedConnection} />
        </Tabs.Content>
      ))}
      <DiscardDialog />
      {/* Here and not in a pane: an export goes on while other tabs are used. */}
      <ExportProgressDialog />
      <TxCloseDialog
        tabTitle={closing?.title ?? null}
        onKeep={() => askClose(null)}
        onRollback={() => closing && closeNow(closing.id)}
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
      return <StructureView target={tab} />
    default:
      return assertNever(tab)
  }
}
