import { useRef, useState, type JSX } from "react"
import { toastError, toastSuccess } from "@/shared/toast"
import { strings } from "@/shared/strings"
import { toAppError, type Credentials, type model } from "@/api"
import { Dialog, DialogTrigger } from "@/shared/ui/dialog"
import { WindowContent } from "@/shared/ui/window"
import { ConnectionForm, type ConnectionFormHandle } from "./connection-form"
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
  // Why the saved password is not used with the new settings.
  const [passwordError, setPasswordError] = useState<string>()
  const form = useRef<ConnectionFormHandle>(null)
  const updateConnection = useUpdateConnection()

  function changeOpen(next: boolean) {
    setPasswordError(undefined)
    setOpen(next)
  }

  async function save(updated: model.Connection, creds: Credentials) {
    setPasswordError(undefined)
    try {
      await updateConnection.mutateAsync({ connection: updated, creds })
      toastSuccess(
        strings.connections.edit.updatedTitle,
        strings.connections.edit.updatedDescription,
      )
      changeOpen(false)
      onUpdated?.(updated)
    } catch (error) {
      const { code, message } = toAppError(error)
      if (code !== "PASSWORD_REQUIRED") {
        toastError(error, strings.connections.connectionErrorTitle)
        return
      }
      setPasswordError(message)
      form.current?.focusPassword()
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>{dialogTrigger}</DialogTrigger>
      <WindowContent
        title={strings.connections.edit.title}
        description={strings.connections.edit.description}
        closable={false}
        className="h-[640px] sm:max-w-[640px]"
      >
        <ConnectionForm
          ref={form}
          mode="edit"
          connection={connection}
          submitLabel={strings.connections.edit.submit}
          pending={updateConnection.isPending}
          onSubmit={save}
          onCancel={() => changeOpen(false)}
          passwordError={passwordError}
        />
      </WindowContent>
    </Dialog>
  )
}
