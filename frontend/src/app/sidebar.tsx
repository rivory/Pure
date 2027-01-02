import { useUiStore } from "@/app/ui-store"
import { ConnectionSwitcher } from "@/features/connections/connection-switcher"
import { ConnectionListDialog } from "@/features/connections/connection-list-dialog"
import { SidebarTabs } from "./sidebar-tabs"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/shared/ui/sidebar"
import { Cable, Settings } from "lucide-react"
import { strings } from "@/shared/strings"

// The sidebar fills the box under the top bar and collapses to icons (Cmd+B,
// the trigger and the rail). Its content is the navigation landmark.
export function AppSidebar() {
  const connectionsDialog = useUiStore((s) => s.connectionsDialog)
  const setConnectionsDialog = useUiStore((s) => s.setConnectionsDialog)
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen)

  const connectionListTrigger = (
    <SidebarMenuButton onSelect={(e) => e.preventDefault()}>
      <Cable />
      <span>{strings.connections.title}</span>
    </SidebarMenuButton>
  )

  return (
    <Sidebar collapsible="icon">
      <nav
        aria-label={strings.app.sidebarLabel}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <SidebarHeader>
          <ConnectionSwitcher onOpen={() => setConnectionsDialog("list")} />
        </SidebarHeader>
        <SidebarContent>
          <SidebarTabs />
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <ConnectionListDialog
                dialogTrigger={connectionListTrigger}
                open={connectionsDialog === "list"}
                onOpenChange={(open) =>
                  setConnectionsDialog(open ? "list" : null)
                }
              />
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={() => setSettingsOpen(true)}>
                <Settings />
                <span>{strings.settings.title}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </nav>
      <SidebarRail />
    </Sidebar>
  )
}
