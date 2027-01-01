import { Bookmark } from "lucide-react"
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { toAppError, type SavedQuery } from "@/api"
import { isMac } from "@/shared/lib/platform"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { renameSaved } from "./save-query"

const text = strings.sql.saved

// Marks the field of a new name: Escape leaves it, and not the palette.
export const RENAMING = "data-renaming"

// The field that takes the place of a row while its query is renamed.
export function RenameForm({
  entry,
  stacked = false,
  onDone,
}: {
  entry: SavedQuery
  // The buttons go under the field, for a narrow list.
  stacked?: boolean
  onDone: () => void
}) {
  const [name, setName] = useState(entry.name)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const errorId = `rename-error-${entry.id}`

  // Back to the field too: a click on the button can have taken the focus.
  function refuse(why: string) {
    setError(why)
    field.current?.focus()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (name.trim() === "") return refuse(text.needsName)
    setBusy(true)
    try {
      await renameSaved(entry, name)
      onDone()
    } catch (e) {
      refuse(toAppError(e).message)
      setBusy(false)
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    // The arrows, Home, End and Enter are for the field, not for the list. A
    // dialog around it still needs Tab, to keep the focus in it, and the window its
    // shortcuts.
    const shortcut = isMac ? event.metaKey : event.ctrlKey
    if (event.key !== "Tab" && !shortcut) event.stopPropagation()
    if (event.key === "Escape") onDone()
  }

  return (
    <form
      {...{ [RENAMING]: "" }}
      onSubmit={submit}
      onKeyDown={onKeyDown}
      className={cn("rounded-md", stacked ? "p-1" : "bg-ps-raise px-3 py-1")}
    >
      <div
        className={cn(
          "flex",
          stacked ? "flex-col gap-2" : "items-center gap-3",
        )}
      >
        {!stacked && (
          <Bookmark
            aria-hidden="true"
            className="size-4 shrink-0 text-ps-text2"
          />
        )}
        <Input
          ref={field}
          autoFocus
          onFocus={(e) => e.target.select()}
          aria-label={text.newName}
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          className={cn("px-2", stacked ? "h-8" : "h-7 min-w-0 flex-1")}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
        />
        <div className="flex shrink-0 gap-2">
          <Button type="submit" size="sm" disabled={busy}>
            {text.rename}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onDone}>
            {text.cancel}
          </Button>
        </div>
      </div>
      {error && (
        <p
          id={errorId}
          role="alert"
          className={cn("py-1 text-xs text-ps-err", !stacked && "pl-7")}
        >
          {error}
        </p>
      )}
    </form>
  )
}
