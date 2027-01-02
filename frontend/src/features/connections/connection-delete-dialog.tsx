import { useState } from "react"
import type { model } from "@/api"
import { strings } from "@/shared/strings"
import { ConfirmDialog } from "@/shared/ui/confirm-dialog"
import { useDeleteConnection } from "./queries"

const text = strings.connections.delete

// Asks before a connection is deleted. `connection` is the one asked about; null
// keeps the dialog closed.
export function ConnectionDeleteDialog({
  connection,
  onClose,
}: {
  connection: model.Connection | null
  onClose: () => void
}) {
  const { mutate, isPending } = useDeleteConnection()
  // Kept while the dialog closes.
  const [name, setName] = useState("")
  if (connection && connection.name !== name) setName(connection.name)

  return (
    <ConfirmDialog
      open={connection !== null}
      title={text.title(name)}
      description={text.description}
      cancel={text.cancel}
      confirm={text.confirm}
      busy={isPending}
      className="sm:max-w-[440px]"
      onCancel={onClose}
      onConfirm={() => connection && mutate(connection, { onSuccess: onClose })}
    />
  )
}
