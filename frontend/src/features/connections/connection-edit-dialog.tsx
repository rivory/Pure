import { useState, type JSX } from "react"
import { toastSuccess } from "@/shared/toast"
import { strings } from "@/shared/strings"
import type { Credentials, model } from "@/api"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog"
import { ConnectionForm } from "./connection-form"
import { useUpdateConnection } from "./queries"

export function ConnectionEditDialog({
  dialogTrigger,
  connection,
  onUpdated,
}: {
  dialogTrigger: JSX.Element
  connection: model.Connection
  // Called with the saved connection, once the update went through.
  onUpdated?: (connection: model.Connection) => void
}) {
  const [open, setOpen] = useState(false)
  const updateConnection = useUpdateConnection()

  async function save(updated: model.Connection, creds: Credentials) {
    try {
      await updateConnection.mutateAsync({ connection: updated, creds })
      toastSuccess(
        strings.connections.edit.updatedTitle,
        strings.connections.edit.updatedDescription,
      )
      setOpen(false)
      onUpdated?.(updated)
    } catch {
      // The query client shows the error toast (see useUpdateConnection).
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{dialogTrigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{strings.connections.edit.title}</DialogTitle>
          <DialogDescription>
            {strings.connections.edit.description}
          </DialogDescription>
        </DialogHeader>
        <ConnectionForm
          mode="edit"
          connection={connection}
          submitLabel={strings.connections.edit.submit}
          pending={updateConnection.isPending}
          onSubmit={save}
        />
      </DialogContent>
    </Dialog>
  )
}
