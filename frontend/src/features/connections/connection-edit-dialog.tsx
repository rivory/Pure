import { useState, type JSX } from "react"
import { toastFailure, toastSuccess } from "@/shared/toast"
import { strings } from "@/shared/strings"
import type { model } from "@/api"
import { z } from "zod"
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
import { useUpdateConnection } from "./queries"

const validateSchema = z.object({
  name: z.string({}),
  username: z.string({}),
  password: z.string({}),
  host: z.string({}),
  port: z.coerce
    .number()
    .refine((val) => `${val}`.length === 4, "Port must be 4 digits long"),
  database: z.string({}),
  sslMode: sslModeSchema,
})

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
  const [formData, setFormData] = useState({
    name: connection.name || "",
    username: connection.username || "",
    password: "", // never prefilled: an empty value keeps the current password
    host: connection.host || "",
    port: connection.port || 5432,
    database: connection.database || "",
    sslMode: (sslModeSchema.safeParse(connection.sslMode).data ??
      "") as SSLMode,
  })

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const { name, value } = e.target
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }))
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()

    let validatedForm: z.infer<typeof validateSchema>
    try {
      validatedForm = validateSchema.parse(formData)
    } catch (err) {
      let errorMessage: string = strings.common.requestProblem
      if (err instanceof z.ZodError) {
        errorMessage = err.issues
          .map((e) => `${e.path}: ${e.message}`)
          .join(", ")
      }

      toastFailure(strings.connections.validationErrorTitle, errorMessage)
      return
    }

    // Create a connection object
    const updatedConnection: model.Connection = {
      id: connection.id, // Keep the original ID
      uuid: connection.uuid, // Keep the original UUID
      name: validatedForm.name,
      type: connection.type, // Keep the original type
      username: validatedForm.username,
      host: validatedForm.host,
      port: validatedForm.port,
      database: validatedForm.database,
      sslMode: validatedForm.sslMode,
      sslRootCert: connection.sslRootCert, // Kept: this form does not edit it yet
      savePassword: connection.savePassword,
    }

    try {
      await updateConnection.mutateAsync({
        connection: updatedConnection,
        password: validatedForm.password,
      })
      toastSuccess(
        strings.connections.edit.updatedTitle,
        strings.connections.edit.updatedDescription,
      )
      setOpen(false)
      onUpdated?.(updatedConnection)
    } catch {
      // The query client shows the error toast (see useUpdateConnection).
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{dialogTrigger}</DialogTrigger>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>{strings.connections.edit.title}</DialogTitle>
          <DialogDescription>
            {strings.connections.edit.description}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="name" className="text-right">
                {strings.connections.fields.name}
              </Label>
              <Input
                id="name"
                name="name"
                value={formData.name}
                onChange={handleChange}
                className="col-span-3"
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="username" className="text-right">
                {strings.connections.fields.username}
              </Label>
              <Input
                id="username"
                name="username"
                value={formData.username}
                onChange={handleChange}
                className="col-span-3"
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="password" className="text-right">
                {strings.connections.fields.password}
              </Label>
              <Input
                id="password"
                name="password"
                value={formData.password}
                onChange={handleChange}
                placeholder={strings.connections.placeholders.passwordUnchanged}
                autoComplete="new-password"
                className="col-span-3"
                type="password"
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="host" className="text-right">
                {strings.connections.fields.host}
              </Label>
              <Input
                id="host"
                name="host"
                value={formData.host}
                onChange={handleChange}
                className="col-span-3"
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="port" className="text-right">
                {strings.connections.fields.port}
              </Label>
              <Input
                id="port"
                name="port"
                value={formData.port}
                onChange={handleChange}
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
                value={formData.database}
                onChange={handleChange}
                placeholder={strings.connections.placeholders.database}
                className="col-span-3"
              />
            </div>
            <SSLModeSelect
              value={formData.sslMode}
              onChange={(sslMode) =>
                setFormData((prev) => ({ ...prev, sslMode }))
              }
            />
          </div>
          <DialogFooter>
            <Button type="submit">{strings.connections.edit.submit}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
