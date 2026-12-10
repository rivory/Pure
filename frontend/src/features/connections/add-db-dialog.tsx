import { Button } from "@/shared/ui/button"
import {
  SSLModeSelect,
  sslModeSchema,
  type SSLMode,
} from "@/features/connections/ssl-mode-select"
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
// import { Plus } from "lucide-react"
import { z } from "zod"
// import { zodResolver } from "@hookform/resolvers/zod"
// import { useForm } from "react-hook-form"
import { AddConnection } from "../../../wailsjs/go/app/ConnectionsAPI"
import { model } from "../../../wailsjs/go/models"
import { useState, type JSX } from "react"
import { toastError, toastFailure } from "@/shared/toast"
import { strings } from "@/shared/strings"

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

export function AddDBDialog({
  refreshDB,
  dialogTrigger,
}: {
  refreshDB: () => void
  dialogTrigger: JSX.Element
}) {
  const [open, setOpen] = useState(false)
  const [sslMode, setSslMode] = useState<SSLMode>("")

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    // Prevent the browser from reloading the page
    e.preventDefault()
    const form = e.currentTarget
    const formData = new FormData(form)
    const data = Object.fromEntries(formData)

    try {
      const validatedForm = validateSchema.parse({ ...data, sslMode })

      AddConnection(
        model.Connection.createFrom({
          name: validatedForm.name,
          username: validatedForm.username,
          host: validatedForm.host,
          port: validatedForm.port,
          database: validatedForm.database,
          sslMode: validatedForm.sslMode,
        }),
        validatedForm.password,
      )
        .then(() => {
          setOpen(false)
          setSslMode("")
          refreshDB()
        })
        .catch((err) => {
          toastError(err, strings.common.requestFailedTitle)
        })
    } catch (err) {
      let errorMessage: string = strings.common.requestProblem
      if (err instanceof z.ZodError) {
        errorMessage = err.message
      }

      toastFailure(strings.common.requestFailedTitle, errorMessage)
    }
  }

  // const form = useForm<z.infer<typeof FormSchema>>({
  //     resolver: zodResolver(FormSchema),
  //     defaultValues: {
  //         name: "",
  //         username: "",
  //         password: "",
  //         host: "",
  //         port: 5542,
  //     },
  // })

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{dialogTrigger}</DialogTrigger>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{strings.connections.addLegacy.title}</DialogTitle>
          <DialogDescription>
            {strings.connections.addLegacy.description}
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
              <Label htmlFor="host" className="text-right">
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
            <Button type="submit">
              {strings.connections.addLegacy.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
