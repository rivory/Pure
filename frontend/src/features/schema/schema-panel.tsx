import { CornerLeftUp } from "lucide-react"
import { useConnectionStore } from "@/features/connections/store"
import { strings } from "@/shared/strings"
import { SidebarGroup } from "@/shared/ui/sidebar"
import { DatabaseSelect } from "./database-select"
import { SchemaSelect } from "./schema-select"
import { SchemaTree } from "./schema-tree"
import { useActiveDatabase } from "./use-active-database"

// The sidebar's schema part, for the database of the tab on screen: the database
// select, the tree of one schema, and under it the schema select.
export function SchemaPanel() {
  const activeKey = useConnectionStore((s) => s.activeKey)
  const database = useActiveDatabase()

  if (activeKey === null) {
    return (
      <SidebarGroup className="group-data-[collapsible=icon]:hidden">
        <div className="flex justify-between p-2 pb-0">
          <CornerLeftUp className="text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            {strings.schema.needConnectionLead}
            <br />
            {strings.schema.needConnectionTail}
          </p>
        </div>
      </SidebarGroup>
    )
  }

  return (
    <SidebarGroup className="min-h-0 flex-1 gap-2 group-data-[collapsible=icon]:hidden">
      <DatabaseSelect />
      <SchemaTree database={database} />
      <SchemaSelect database={database} />
    </SidebarGroup>
  )
}
