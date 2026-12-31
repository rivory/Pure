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
import { ScrollArea } from "@/shared/ui/scroll-area"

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

  // Calculate the height of the container
  const maxVisibleItems = 5
  const maxHeight = `${Math.min(maxVisibleItems, maxVisibleItems) * 3.5}rem`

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
          <DialogDescription>
            {strings.connections.list.description}
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-md border" style={{ height: maxHeight }}>
          <ScrollArea className="h-full">
            <div className="pr-4">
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
          </ScrollArea>
        </div>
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
