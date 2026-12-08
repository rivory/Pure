import { NavDatabase } from "@/components/nav-database"
import { ConnectionSwitcher } from "@/components/connection-switcher"
import { ConnectionListDialog } from "@/components/connection/connection-list-dialog"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { model } from "../../wailsjs/go/models"
import { Dispatch, SetStateAction } from "react"
import { Cable } from "lucide-react"

interface AppSidebarProps {
  readonly connections: model.Connection[]
  readonly refreshConnection: () => void
  onSelectConnection: Dispatch<SetStateAction<model.Connection | undefined>>
  readonly connected: boolean
}

export function AppSidebar({
  connections,
  refreshConnection,
  onSelectConnection,
  connected,
}: AppSidebarProps) {
  const connectionListTrigger = (
    <SidebarMenuButton onSelect={(e) => e.preventDefault()}>
      <div className="flex size-6 items-center justify-center rounded-md border bg-background">
        <Cable className="size-4" />
      </div>
      <div className="text-muted-foreground">Connections</div>
    </SidebarMenuButton>
  )

  return (
    <Sidebar
      collapsible="icon"
      variant="floating"
      className="overflow-hidden mt-[25px] h-auto"
    >
      <SidebarHeader>
        <ConnectionSwitcher
          connections={connections}
          refreshConnection={refreshConnection}
          onSelectConnection={onSelectConnection}
        />
      </SidebarHeader>
      <SidebarContent>
        <NavDatabase connected={connected} />
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <ConnectionListDialog dialogTrigger={connectionListTrigger} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
