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
import { useShallow } from "zustand/react/shallow"
import { formatShortcut } from "@/app/commands/shortcut"
import { Button } from "@/shared/ui/button"
import { Kbd } from "@/shared/ui/kbd"
import { strings } from "@/shared/strings"
import type { model } from "@/api"

interface QueryTabsProps {
  selectedConnection?: model.Connection
}

const titleOf = (tabs: Tab[], id: string | null) =>
  tabs.find((t) => t.id === id)?.title ?? null

// The bar of tabs, and the view of each. What is here is drawn again when tabs
// open, close or move, and not when one of them changes: the text of a query is
// in its tab, and changes on every key typed.
export function QueryTabs({ selectedConnection }: QueryTabsProps) {
  const ids = useTabsStore(useShallow((s) => s.tabs.map((t) => t.id)))
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const setActive = useTabsStore((s) => s.setActive)
  const addTab = useTabsStore((s) => s.addTab)

  return (
    <Tabs.Root
      value={activeTabId}
      onValueChange={setActive}
      className="flex h-full min-h-0 flex-col"
    >
      <RestoredBanner />
      <div className="flex h-9 flex-none items-center border-b border-ps-line bg-ps-side">
        <Tabs.List className="flex min-w-0 overflow-x-auto whitespace-nowrap scrollbar-none">
          {ids.map((id) => (
            <TabHandle
              key={id}
              tabId={id}
              selectedConnection={selectedConnection}
            />
          ))}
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

      {ids.map((id) => (
        <Tabs.Content key={id} value={id} className="min-h-0 flex-1">
          <TabView tabId={id} selectedConnection={selectedConnection} />
        </Tabs.Content>
      ))}
      <DiscardDialog />
      {/* Here and not in a pane: an export goes on while other tabs are used. */}
      <ExportProgressDialog />
      <ClosingDialog />
    </Tabs.Root>
  )
}

// A tab in the bar: its title, its connection when it is not the one in the
// sidebar, the mark of an open transaction, and the button that closes it.
function TabHandle({
  tabId,
  selectedConnection,
}: {
  tabId: string
  selectedConnection?: model.Connection
}) {
  const title = useTabsStore((s) => titleOf(s.tabs, tabId) ?? "")
  const ownKey = useTabsStore(
    (s) => s.tabs.find((t) => t.id === tabId)?.connectionId,
  )
  const runKey = useSessionStore((s) => s.runs[tabId]?.connectionKey)
  const txOpen = useSessionStore(
    (s) => (s.runs[tabId]?.txStatus ?? "idle") !== "idle",
  )
  const { data: connections } = useConnections()

  const key = runKey ?? ownKey
  const here = selectedConnection && connectionKey(selectedConnection) === key
  const elsewhere =
    key && !here
      ? connections?.find((c) => connectionKey(c) === key)?.name
      : undefined

  return (
    // The close button sits next to the tab, not inside it: a button cannot hold
    // another one.
    <div
      role="presentation"
      className="flex h-9 flex-none items-center border-r border-ps-line transition-colors hover:bg-ps-raise has-[[role=tab]:focus-visible]:bg-ps-raise! has-data-[state=active]:bg-ps-bg has-data-[state=active]:shadow-[inset_0_-2px_0_var(--ps-link)]"
    >
      <Tabs.Trigger
        value={tabId}
        // With the keyboard on it, the whole tab is raised (above).
        className="h-9 pl-4 pr-1 text-ps-text2 outline-none focus-visible:text-ps-text data-[state=active]:text-ps-text"
      >
        {title}
        {elsewhere && (
          <span className="ml-2 text-xs text-ps-muted">
            {strings.sql.connectionLabel(elsewhere)}
          </span>
        )}
        {txOpen && (
          <>
            <i
              aria-hidden
              className="ml-1.5 inline-block size-2 rounded-full bg-ps-warn align-middle"
            />
            <span className="sr-only">, {strings.sql.openTransaction}</span>
          </>
        )}
      </Tabs.Trigger>
      <button
        type="button"
        aria-label={strings.sql.closeTab(title)}
        className="mr-2 flex size-5 flex-none items-center justify-center rounded-sm text-ps-muted outline-none hover:text-ps-text focus-visible:ring-2 focus-visible:ring-ps-link"
        // The focus stays where it was, in the editor most often.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => requestCloseTab(tabId)}
      >
        <X className="size-3.5" />
      </button>
    </div>
  )
}

// The question before a tab with an open transaction is closed.
function ClosingDialog() {
  const tabId = useTabsStore((s) => s.closingTabId)
  const title = useTabsStore((s) => titleOf(s.tabs, s.closingTabId))
  return (
    <TxCloseDialog
      tabTitle={title}
      onKeep={() => useTabsStore.getState().askClose(null)}
      onRollback={() => tabId && closeNow(tabId)}
    />
  )
}

// The view of one tab, chosen by its kind.
function TabView({
  tabId,
  selectedConnection,
}: {
  tabId: string
  selectedConnection?: model.Connection
}) {
  // Of a query, only that it is one: its pane reads what it needs.
  const tab = useTabsStore((s) => {
    const found = s.tabs.find((t) => t.id === tabId)
    return found?.kind === "query" ? found.kind : found
  })
  if (tab === undefined) return null
  if (tab === "query") {
    return <QueryPane selectedConnection={selectedConnection} tabId={tabId} />
  }
  return <StructureView target={tab} />
}
