import { ChevronsUpDown, Plus, Database, Edit3 } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/shared/ui/sidebar"
import { Button } from "@/shared/ui/button"
import { strings } from "@/shared/strings"
import { ConnectionAddDialog } from "./connection-add-dialog"
import { ConnectionEditDialog } from "./connection-edit-dialog"
import { connectionKey } from "./connection-key"
import { noConnections, useActiveConnection, useConnections } from "./queries"
import { useConnectionStore, useNeedsPassword } from "./store"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/shared/ui/tooltip"

export function ConnectionSwitcher() {
  // Every hook runs on every render, before any early return.
  const { isMobile } = useSidebar()
  const { data } = useConnections()
  const connections = data ?? noConnections
  const activeConnection = useActiveConnection()
  const select = useConnectionStore((s) => s.select)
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

  const trigger = (
    <DropdownMenuItem
      onSelect={(e) => e.preventDefault()}
      className="gap-2 p-2"
    >
      <div className="flex size-6 items-center justify-center rounded-md border bg-background">
        <Plus className="size-4" />
      </div>
      <div className="font-medium text-muted-foreground">
        {strings.connections.addConnection}
      </div>
    </DropdownMenuItem>
  )

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="h-13 px-3 border border-sidebar-border group-data-[collapsible=icon]:justify-center data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <Database className="hidden size-4 group-data-[collapsible=icon]:block" />
              <span className="grid min-w-0 flex-1 text-left group-data-[collapsible=icon]:hidden">
                <span className="truncate font-medium text-ps-text">
                  {shown.name}
                </span>
                <span className="truncate text-xs leading-4 text-ps-muted">
                  {strings.connections.databaseOn(shown.database, shown.host)}
                </span>
              </span>
              <ChevronsUpDown className="ml-auto group-data-[collapsible=icon]:hidden" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-[--radix-dropdown-menu-trigger-width] min-w-56 rounded-lg"
            align="start"
            side={isMobile ? "bottom" : "right"}
            sideOffset={4}
          >
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              {strings.connections.title}
            </DropdownMenuLabel>
            {connections.map((connection) => (
              <div key={connectionKey(connection)} className="flex">
                <DropdownMenuItem
                  onClick={() => select(connectionKey(connection))}
                  className="flex-1 gap-2 p-2"
                >
                  <div className="flex size-6 items-center justify-center rounded-sm border">
                    <Database className="size-4 shrink-0" />
                  </div>
                  {connection.name}
                </DropdownMenuItem>
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <ConnectionEditDialog
                        connection={connection}
                        onUpdated={(updated) => select(connectionKey(updated))}
                        dialogTrigger={
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 mr-1 my-auto"
                            onClick={(e) => {
                              e.stopPropagation() // Prevent triggering dropdown item click
                            }}
                          >
                            <Edit3 className="size-4" />
                          </Button>
                        }
                      />
                    </TooltipTrigger>
                    <TooltipContent>
                      <p>{strings.connections.editConnection}</p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>
            ))}
            <DropdownMenuSeparator />
            <ConnectionAddDialog dialogTrigger={trigger} />
          </DropdownMenuContent>
        </DropdownMenu>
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
