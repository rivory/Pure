import { useState, type FormEvent } from "react"
import { toAppError } from "@/api"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { strings } from "@/shared/strings"
import { deleteSaved, store, useSaveStore } from "./save-query"

const text = strings.sql.saved

function NameForm() {
  const naming = useSaveStore((s) => s.naming)
  const [name, setName] = useState("")
  const [error, setError] = useState<string | null>(null)
  if (!naming) return null

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!naming) return
    const { tabId, ...query } = naming
    try {
      await store(tabId, { ...query, name })
      useSaveStore.setState({ naming: null })
    } catch (e) {
      setError(toAppError(e).message)
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3">
      <Input
        autoFocus
        aria-label={text.name}
        placeholder={text.name}
        value={name}
        onChange={(e) => {
          setName(e.target.value)
          setError(null)
        }}
      />
      {error && (
        <p role="alert" className="text-sm text-ps-err">
          {error}
        </p>
      )}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button
          type="button"
          variant="outline"
          onClick={() => useSaveStore.setState({ naming: null })}
        >
          {text.cancel}
        </Button>
        <Button type="submit" disabled={name.trim() === ""}>
          {text.save}
        </Button>
      </DialogFooter>
    </form>
  )
}

// The name of a query being saved, and the question before one is deleted.
export function SaveDialogs() {
  const naming = useSaveStore((s) => s.naming)
  const deleting = useSaveStore((s) => s.deleting)

  return (
    <>
      <Dialog
        open={naming !== null}
        onOpenChange={(open) => {
          if (!open) useSaveStore.setState({ naming: null })
        }}
      >
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{text.title}</DialogTitle>
            <DialogDescription>{text.body}</DialogDescription>
          </DialogHeader>
          <NameForm />
        </DialogContent>
      </Dialog>
      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) useSaveStore.setState({ deleting: null })
        }}
      >
        <DialogContent role="alertdialog" className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{text.deleteTitle(deleting?.name ?? "")}</DialogTitle>
            <DialogDescription>{text.deleteBody}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => useSaveStore.setState({ deleting: null })}
            >
              {text.cancel}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => deleting && void deleteSaved(deleting)}
            >
              {text.delete}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
