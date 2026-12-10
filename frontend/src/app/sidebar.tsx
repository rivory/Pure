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
import { model } from "../../wailsjs/go/models"
import { Dispatch, SetStateAction } from "react"
import { Cable } from "lucide-react"
import { strings } from "@/shared/strings"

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
      <div className="text-muted-foreground">{strings.connections.title}</div>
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
