import { useState, type JSX } from "react"
import { useControllableOpen } from "@/shared/hooks/use-controllable-open"
import type { model } from "@/api"
import { strings } from "@/shared/strings"
import { cn } from "@/shared/lib/utils"

import { ConnectionAddDialog } from "./connection-add-dialog"
import { ConnectionEditDialog } from "./connection-edit-dialog"
import { connectionKey } from "./connection-key"
import { noConnections, useConnections } from "./queries"
import { useConnectionStore } from "./store"

import { PlugZap, Pencil, Trash2 } from "lucide-react"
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
  const [activeItem, setActiveItem] = useState<number | null>(null)
  const { data } = useConnections()
  const connections = data ?? noConnections
  const select = useConnectionStore((s) => s.select)

  // Calculate the height of the container
  const maxVisibleItems = 5
  const maxHeight = `${Math.min(maxVisibleItems, maxVisibleItems) * 3.5}rem`

  const connectionAddTrigger = (
    <Button>{strings.connections.newConnection}</Button>
  )

  const connectionEditTrigger = (
    <button className="p-2 hover:bg-primary/90 hover:text-primary-foreground aspect-square  rounded-lg transition-colors duration-200 ease-in-out">
      <Pencil className="h-4 w-4" />
    </button>
  )

  // The same path as the switcher: the app activates the selected connection.
  const onItemClick = (item: model.Connection) => {
    select(connectionKey(item))
    setOpen(false)
  }

  // TODO: delete item
  const onDeleteItem = (item: model.Connection) => {
    console.log(`Delete: ${item.name}`)
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{dialogTrigger}</DialogTrigger>
      <DialogContent className="sm:max-w-[425px]">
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
                <div
                  key={connectionKey(item)}
                  className={cn(
                    "group flex items-center w-full text-left",
                    "transition-colors duration-200 ease-in-out",
                    "hover:bg-accent hover:text-accent-foreground",
                    activeItem === item.id &&
                      "bg-accent text-accent-foreground",
                    index !== connections.length - 1 &&
                      "border-b border-border",
                  )}
                  onMouseEnter={() => setActiveItem(item.id)}
                  onMouseLeave={() => setActiveItem(null)}
                >
                  <button
                    className="flex-grow flex items-center justify-between  p-4 cursor-pointer"
                    onClick={() => onItemClick(item)}
                  >
                    <div
                      className={cn(
                        "transition-colors duration-200 ease-in-out",
                        "flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground mr-6",
                        activeItem === item.id && "bg-ps-ok text-ps-bg",
                      )}
                    >
                      <PlugZap className="size-4" />
                    </div>
                    <div className="flex-1 text-left">
                      <div className="font-medium">{item.name}</div>
                      <div className="text-sm text-muted-foreground group-hover:text-accent-foreground">
                        {item.host}:{item.port}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center pr-2">
                    <ConnectionEditDialog
                      dialogTrigger={connectionEditTrigger}
                      connection={item}
                    />
                    <button
                      className="p-2 hover:bg-destructive hover:text-destructive-foreground aspect-square  rounded-lg transition-colors duration-200 ease-in-out"
                      onClick={(e) => {
                        e.stopPropagation()
                        onDeleteItem(item)
                      }}
                      aria-label={strings.connections.deleteConnection(
                        item.name,
                      )}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </ScrollArea>
        </div>
        <DialogFooter>
          <ConnectionAddDialog dialogTrigger={connectionAddTrigger} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
