import { ChevronsUpDown, Database, Plus } from "lucide-react"
import { cn } from "@/shared/lib/utils"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/shared/ui/sidebar"
import { Button } from "@/shared/ui/button"
import { strings } from "@/shared/strings"
import { ConnectionAddDialog } from "./connection-add-dialog"
import { noConnections, useActiveConnection, useConnections } from "./queries"
import { useConnectionStore, useNeedsPassword } from "./store"

// The connection in use. It opens the window with all of them.
export function ConnectionSwitcher({ onOpen }: { onOpen: () => void }) {
  // Every hook runs on every render, before any early return.
  const { data } = useConnections()
  const connections = data ?? noConnections
  const activeConnection = useActiveConnection()
  const needsPassword = useNeedsPassword()
  const passwordOpen = useConnectionStore((s) => s.passwordOpen)
  const setPasswordOpen = useConnectionStore((s) => s.setPasswordOpen)

  if (connections.length === 0) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <ConnectionAddDialog
            dialogTrigger={
              <SidebarMenuButton variant="outline">
                <Plus />
                {strings.connections.addDatabase}
              </SidebarMenuButton>
            }
          />
        </SidebarMenuItem>
      </SidebarMenu>
    )
  }

  // Until the first connection is selected, the trigger shows the first one,
  // which is the one that gets selected.
  const shown = activeConnection ?? connections[0]

  const badge = shown.production
    ? strings.connections.list.groups.production
    : shown.readOnly && strings.connections.manage.readOnly

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          size="lg"
          aria-haspopup="dialog"
          className="h-13 px-3 border border-sidebar-border group-data-[collapsible=icon]:justify-center"
          onClick={onOpen}
        >
          <Database className="hidden size-4 group-data-[collapsible=icon]:block" />
          <span className="grid min-w-0 flex-1 text-left group-data-[collapsible=icon]:hidden">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium text-ps-text">
                {shown.name}
              </span>
              {badge && (
                <span
                  className={cn(
                    "flex-none rounded-full border px-2 text-xs leading-5",
                    shown.production
                      ? "border-ps-err text-ps-err"
                      : "border-ps-line text-ps-text2",
                  )}
                >
                  {badge}
                </span>
              )}
            </span>
            <span className="truncate text-xs leading-4 text-ps-muted">
              {strings.connections.databaseOn(shown.database, shown.host)}
            </span>
          </span>
          <ChevronsUpDown className="ml-auto group-data-[collapsible=icon]:hidden" />
        </SidebarMenuButton>
        {needsPassword && !passwordOpen && (
          <Button
            variant="outline"
            size="sm"
            className="mt-2 w-full group-data-[collapsible=icon]:hidden"
            onClick={() => setPasswordOpen(true)}
          >
            {strings.connections.password.enter}
          </Button>
        )}
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
