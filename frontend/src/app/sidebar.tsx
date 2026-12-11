import { useUiStore } from "@/app/ui-store"
import { NavDatabase } from "@/features/schema/database-nav"
import { ConnectionSwitcher } from "@/features/connections/connection-switcher"
import { ConnectionListDialog } from "@/features/connections/connection-list-dialog"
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
import { Cable } from "lucide-react"
import { strings } from "@/shared/strings"

// The sidebar fills the box under the top bar and collapses to icons (Cmd+B,
// the trigger and the rail). Its content is the navigation landmark.
export function AppSidebar() {
  const connectionsDialog = useUiStore((s) => s.connectionsDialog)
  const setConnectionsDialog = useUiStore((s) => s.setConnectionsDialog)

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
          <ConnectionSwitcher />
        </SidebarHeader>
        <SidebarContent>
          <NavDatabase />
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
          </SidebarMenu>
        </SidebarFooter>
      </nav>
      <SidebarRail />
    </Sidebar>
  )
}
