import { useState, useEffect, useCallback, type JSX } from "react"
import { model } from "../../../wailsjs/go/models"
import {
  ListConnections,
  SetActiveConnection,
} from "../../../wailsjs/go/app/ConnectionsAPI"
import { toastFailure } from "@/shared/toast"
import { strings } from "@/shared/strings"
import { cn } from "@/shared/lib/utils"

import { ConnectionAddDialog } from "./connection-add-dialog"
import { ConnectionEditDialog } from "./connection-edit-dialog"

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

export function ConnectionListDialog({
  dialogTrigger,
}: {
  dialogTrigger: JSX.Element
}) {
  const [open, setOpen] = useState(false)
  const [connections, SetConnections] = useState(Array<model.Connection>)
  const [activeItem, setActiveItem] = useState<number | null>(null)

  // Calculate the height of the container
  const maxVisibleItems = 5
  const maxHeight = `${Math.min(maxVisibleItems, maxVisibleItems) * 3.5}rem`

  const GetListConnections = useCallback(() => {
    ListConnections()
      .then((result) => {
        SetConnections(result)
      })
      .catch((err) => {
        console.error(err)
        toastFailure(
          strings.connections.loadFailedTitle,
          err instanceof Error ? err.message : strings.common.genericError,
        )
      })
  }, [])

  useEffect(() => {
    // only fetch the list when the dialog is open
    if (open === true) {
      GetListConnections()
    }
  }, [open, GetListConnections])

  const connectionAddTrigger = (
    <Button>{strings.connections.newConnection}</Button>
  )

  const connectionEditTrigger = (
    <button className="p-2 hover:bg-primary/90 hover:text-primary-foreground aspect-square  rounded-lg transition-colors duration-200 ease-in-out">
      <Pencil className="h-4 w-4" />
    </button>
  )

  const onItemClick = (item: model.Connection) => {
    console.log(`Clicked: ${item.name}`)
    SetActiveConnection(item)
      .then(() => {
        console.log("connected to db ")
        setOpen(false)
      })
      .catch((err) => {
        console.error(err) // TODO: better error handling
        toastFailure(
          strings.connections.setActiveFailedTitle,
          err instanceof Error ? err.message : strings.common.genericError,
        )
      })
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
                  key={item.id}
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
                        activeItem === item.id && "bg-green-400",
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
                      callback={GetListConnections}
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
          <ConnectionAddDialog
            dialogTrigger={connectionAddTrigger}
            callback={GetListConnections}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
