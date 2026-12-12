import { useRef } from "react"
import type { model } from "@/api"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { strings } from "@/shared/strings"
import { useDeleteConnection } from "./queries"

// Asks before a connection is deleted. The focus starts on Cancel, so a
// reflex Enter does not delete. `connection` is the one asked about; null keeps
// the dialog closed.
export function ConnectionDeleteDialog({
  connection,
  onClose,
}: {
  connection: model.Connection | null
  onClose: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const { mutate, isPending } = useDeleteConnection()

  return (
    <Dialog
      open={connection !== null}
      onOpenChange={(open) => {
        if (!open && !isPending) onClose()
      }}
    >
      <DialogContent
        className="sm:max-w-[425px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          cancel.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{strings.connections.delete.title}</DialogTitle>
          <DialogDescription>
            {strings.connections.delete.description(connection?.name ?? "")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            ref={cancel}
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={onClose}
          >
            {strings.connections.delete.cancel}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={isPending}
            onClick={() => {
              if (!connection) return
              mutate(connection, { onSuccess: onClose })
            }}
          >
            {strings.connections.delete.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
