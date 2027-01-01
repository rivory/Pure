import { type JSX } from "react"
import { useControllableOpen } from "@/shared/hooks/use-controllable-open"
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
import { useAddConnection } from "./queries"

// The dialog for a new connection. It keeps its own open state unless `open` is
// given (the palette opens one from the UI store, and that one has no trigger).
export function ConnectionAddDialog({
  dialogTrigger,
  open: openProp,
  onOpenChange,
}: {
  dialogTrigger?: JSX.Element
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [open, setOpen] = useControllableOpen(openProp, onOpenChange)
  const addConnection = useAddConnection()

  async function save(connection: model.Connection, creds: Credentials) {
    try {
      await addConnection.mutateAsync({ connection, creds })
      setOpen(false)
    } catch {
      // The query client shows the error toast (see useAddConnection), and the
      // form stays open with what was typed.
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {dialogTrigger && <DialogTrigger asChild>{dialogTrigger}</DialogTrigger>}
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{strings.connections.add.title}</DialogTitle>
          <DialogDescription>
            {strings.connections.add.description}
          </DialogDescription>
        </DialogHeader>
        <ConnectionForm
          mode="add"
          submitLabel={strings.connections.add.submit}
          pending={addConnection.isPending}
          onSubmit={save}
        />
      </DialogContent>
    </Dialog>
  )
}
