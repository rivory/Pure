import { useState, type JSX } from "react"
import { useControllableOpen } from "@/shared/hooks/use-controllable-open"
import type { model } from "@/api"
import { strings } from "@/shared/strings"

import { ConnectionAddDialog } from "./connection-add-dialog"
import { ConnectionDeleteDialog } from "./connection-delete-dialog"
import { connectionKey } from "./connection-key"
import { ConnectionRow } from "./connection-row"
import { noConnections, useConnections } from "./queries"
import { useConnectionStore } from "./store"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog"
import { Button } from "@/shared/ui/button"

// The list of connections. It keeps its own open state unless `open` is given
// (the palette opens it from the UI store).
export function ConnectionListDialog({
  dialogTrigger,
  open: openProp,
  onOpenChange,
}: {
  dialogTrigger: JSX.Element
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [open, setOpen] = useControllableOpen(openProp, onOpenChange)
  const [deleting, setDeleting] = useState<model.Connection | null>(null)
  const { data } = useConnections()
  const connections = data ?? noConnections
  const select = useConnectionStore((s) => s.select)

  const connectionAddTrigger = (
    <Button>{strings.connections.newConnection}</Button>
  )

  // The same path as the switcher: the app activates the selected connection.
  const onItemClick = (item: model.Connection) => {
    select(connectionKey(item))
    setOpen(false)
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{dialogTrigger}</DialogTrigger>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{strings.connections.title}</DialogTitle>
          <DialogDescription className="sr-only">
            {strings.connections.list.description}
          </DialogDescription>
        </DialogHeader>
        {connections.length > 0 && (
          <div className="max-h-80 overflow-y-auto rounded-lg border">
            {connections.map((item, index) => (
              <ConnectionRow
                key={connectionKey(item)}
                connection={item}
                last={index === connections.length - 1}
                onSelect={() => onItemClick(item)}
                onDelete={() => setDeleting(item)}
              />
            ))}
          </div>
        )}
        <DialogFooter>
          <ConnectionAddDialog dialogTrigger={connectionAddTrigger} />
        </DialogFooter>
        <ConnectionDeleteDialog
          connection={deleting}
          onClose={() => setDeleting(null)}
        />
      </DialogContent>
    </Dialog>
  )
}
