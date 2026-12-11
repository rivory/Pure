import { useUiStore } from "@/app/ui-store"
import { ConnectionAddDialog } from "@/features/connections/connection-add-dialog"

// The "new connection" form the palette opens. It has no trigger: the UI store
// says when it is open. (The list of connections is in the sidebar, with its
// trigger, and takes the same store value; see sidebar.tsx.)
export function PaletteConnectionDialogs() {
  const dialog = useUiStore((s) => s.connectionsDialog)
  const setDialog = useUiStore((s) => s.setConnectionsDialog)

  return (
    <ConnectionAddDialog
      open={dialog === "add"}
      onOpenChange={(open) => setDialog(open ? "add" : null)}
    />
  )
}
