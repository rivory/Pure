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
import { ListDatabase } from "../../../wailsjs/go/app/SchemaAPI"
import { useEffect, useState } from "react"
import { model } from "../../../wailsjs/go/models"
import { toastFailure, toastInfo, toastSuccess } from "@/shared/toast"
import { strings } from "@/shared/strings"

export function NavDatabase({ connected }: { connected: boolean }) {
  const [databases, setDatabases] = useState(Array<model.Database>)

  useEffect(() => {
    // The list needs an active connection, which is set after the first render
    // (and after a restart, once the saved connections are loaded).
    if (!connected) return

    // Toast notification for database loading
    // The result replaces this toast instead of stacking under it.
    const loadingId = toastInfo(
      strings.schema.loadingTitle,
      strings.schema.loadingDescription,
    )

    ListDatabase()
      .then((result) => {
        console.log(result)
        setDatabases(result || [])

        // Success toast
        toastSuccess(
          strings.schema.loadedTitle,
          result
            ? strings.schema.loadedDescription(result.length)
            : strings.schema.noneFound,
          loadingId,
        )
      })
      .catch((err) => {
        console.log(err)

        // Error toast
        let errorMessage: string
        if (err instanceof Error) {
          errorMessage = err.message
        } else if (typeof err === "string") {
          errorMessage = err
        } else {
          errorMessage = JSON.stringify(err)
        }

        toastFailure(strings.schema.loadErrorTitle, errorMessage, loadingId)
      })
  }, [connected])
  if (!connected) {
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
