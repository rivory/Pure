import { useState, type JSX } from "react"
import { useControllableOpen } from "@/shared/hooks/use-controllable-open"
import { toastFailure } from "@/shared/toast"
import { strings } from "@/shared/strings"
import { z } from "zod"
import { model } from "@/api"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Button } from "@/shared/ui/button"
import { SSLModeSelect, sslModeSchema, type SSLMode } from "./ssl-mode-select"
import { useAddConnection } from "./queries"

const validateSchema = z.object({
  username: z.string({}),
  name: z.string({}),
  password: z.string({}),
  host: z.string({}),
  port: z.coerce
    .number()
    .refine((val) => `${val}`.length === 4, "Port must be 4 digits long"),
  database: z.string({}),
  sslMode: sslModeSchema,
})

// The form for a new connection. It keeps its own open state unless `open` is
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
  const [sslMode, setSslMode] = useState<SSLMode>("")
  const addConnection = useAddConnection()

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    // Prevent the browser from reloading the page
    e.preventDefault()
    const form = e.currentTarget
    const formData = new FormData(form)
    const data = Object.fromEntries(formData)

    let validatedForm: z.infer<typeof validateSchema>
    try {
      validatedForm = validateSchema.parse({ ...data, sslMode })
    } catch (err) {
      let errorMessage: string = strings.common.requestProblem
      if (err instanceof z.ZodError) {
        errorMessage = err.message
      }

      toastFailure(strings.common.requestFailedTitle, errorMessage)
      return
    }

    try {
      await addConnection.mutateAsync({
        connection: model.Connection.createFrom({
          name: validatedForm.name,
          username: validatedForm.username,
          host: validatedForm.host,
          port: validatedForm.port,
          database: validatedForm.database,
          sslMode: validatedForm.sslMode,
          // The Go side turns it off on a computer without a keychain. The
          // form gets its own choice with the stage 3a form.
          savePassword: true,
        }),
        password: validatedForm.password,
      })
      setOpen(false)
      setSslMode("")
    } catch {
      // The query client shows the error toast (see useAddConnection).
    }
  }

  // TODO: add ssl mode
  // TODO: store password in keychain ??
  // TODO: add optional database name

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {dialogTrigger && <DialogTrigger asChild>{dialogTrigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>{strings.connections.add.title}</DialogTitle>
          <DialogDescription>
            {strings.connections.add.description}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="name" className="text-right">
                {strings.connections.fields.name}
              </Label>
              <Input id="name" name="name" className="col-span-3" />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="username" className="text-right">
                {strings.connections.fields.username}
              </Label>
              <Input id="username" name="username" className="col-span-3" />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="password" className="text-right">
                {strings.connections.fields.password}
              </Label>
              <Input
                id="password"
                name="password"
                className="col-span-3"
                type="password"
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="host" className="text-right">
                {strings.connections.fields.host}
              </Label>
              <Input id="host" name="host" className="col-span-3" />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="port" className="text-right">
                {strings.connections.fields.port}
              </Label>
              <Input
                id="port"
                name="port"
                className="col-span-3"
                type="number"
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="database" className="text-right">
                {strings.connections.fields.database}
              </Label>
              <Input
                id="database"
                name="database"
                placeholder={strings.connections.placeholders.database}
                className="col-span-3"
              />
            </div>
            <SSLModeSelect value={sslMode} onChange={setSslMode} />
          </div>
          <DialogFooter>
            <Button type="submit">{strings.connections.add.submit}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
