import { Database, ChevronRight } from "lucide-react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/ui/collapsible"
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/shared/ui/sidebar"
import { CornerLeftUp } from "lucide-react"
import { strings } from "@/shared/strings"
import { useIsConnected } from "@/features/connections/store"
import { useDatabases } from "./queries"

export function NavDatabase() {
  const connected = useIsConnected()
  const { data: databases } = useDatabases()

  // Before the first list there is nothing to show. While another connection
  // is being activated the list of the previous one stays.
  if (!connected && !databases) {
    return (
      <SidebarGroup className="group-data-[collapsible=icon]:hidden">
        <SidebarMenu>
          <div className="p-2 pb-0">
            <div className="space-y-1 flex justify-between">
              <CornerLeftUp className="text-muted-foreground"></CornerLeftUp>

              <p className="text-sm text-muted-foreground">
                {strings.schema.needConnectionLead}
                <br />
                {strings.schema.needConnectionTail}
              </p>
            </div>
          </div>
        </SidebarMenu>
      </SidebarGroup>
    )
  }
  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <SidebarMenu>
        <SidebarGroupLabel>{strings.schema.databases}</SidebarGroupLabel>
        {databases?.map((db) => (
          <Collapsible
            key={db.Name}
            asChild
            // defaultOpen={item.isActive}
            className="group/collapsible"
          >
            <SidebarMenuItem>
              <CollapsibleTrigger asChild>
                <SidebarMenuButton tooltip={db.Name}>
                  <Database />
                  {/* {item.icon && <item.icon />} */}
                  <span>{db.Name}</span>
                  <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                </SidebarMenuButton>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <SidebarMenuSub>
                  {db.Tables?.map((table) => (
                    <SidebarMenuSubItem key={table}>
                      <SidebarMenuSubButton asChild>
                        {/* <a href={subItem.url}> */}
                        <span>{table}</span>
                        {/* </a> */}
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                  ))}
                </SidebarMenuSub>
              </CollapsibleContent>
            </SidebarMenuItem>
          </Collapsible>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  )
}
