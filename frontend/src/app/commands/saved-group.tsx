import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Bookmark, Pencil, Trash2, type LucideIcon } from "lucide-react"
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { saved, toAppError, type SavedQuery } from "@/api"
import { renameSaved, useSaveStore } from "@/features/sql/save-query"
import { queryKeys } from "@/shared/lib/query-keys"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { CommandGroup, CommandItem } from "@/shared/ui/command"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { useSearchConnection } from "./history-group"

const text = strings.sql.saved

export const SAVED_VALUE = "saved:"

export const savedValue = (entry: SavedQuery) => SAVED_VALUE + entry.id

export function useSaved(needle: string, wanted: boolean) {
  const connection = useSearchConnection()
  const changes = useSaveStore((s) => s.changes)
  const enabled = wanted && connection !== null
  const { data, isError } = useQuery({
    queryKey: queryKeys.saved(connection, needle, changes),
    queryFn: () => saved.search(connection ?? "", needle),
    enabled,
    gcTime: 0,
    placeholderData: keepPreviousData,
    meta: { silent: true },
  })

  return {
    entries: enabled ? (data ?? []) : [],
    none: !enabled || isError || data?.length === 0,
  }
}

// Marks the field of a new name: Escape leaves it, and not the palette.
export const RENAMING = "data-renaming"

// The field that takes the place of a row while its query is renamed.
function RenameForm({
  entry,
  onDone,
}: {
  entry: SavedQuery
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
    // The arrows, Home, End and Enter are for the field, not for the list. The
    // dialog still needs Tab, to keep the focus in it.
    if (event.key !== "Tab") event.stopPropagation()
    if (event.key === "Escape") onDone()
  }

  return (
    <form
      {...{ [RENAMING]: "" }}
      onSubmit={submit}
      onKeyDown={onKeyDown}
      className="rounded-md bg-ps-raise px-3 py-1"
    >
      <div className="flex items-center gap-3">
        <Bookmark
          aria-hidden="true"
          className="size-4 shrink-0 text-ps-text2"
        />
        <Input
          ref={field}
          autoFocus
          onFocus={(e) => e.target.select()}
          aria-label={text.newName}
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          className="h-7 min-w-0 flex-1 px-2"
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
        <p id={errorId} role="alert" className="py-1 pl-7 text-xs text-ps-err">
          {error}
        </p>
      )}
    </form>
  )
}

// A button at the end of a row, which does not open the row: neither a click nor
// Enter reaches the list.
function RowButton({
  icon: Icon,
  label,
  title,
  className,
  onPress,
}: {
  icon: LucideIcon
  label: string
  title: string
  className: string
  onPress: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      className={cn("shrink-0 rounded p-0.5 text-ps-muted", className)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.stopPropagation()
      }}
      onClick={(e) => {
        e.stopPropagation()
        onPress()
      }}
    >
      <Icon aria-hidden="true" className="size-3.5" />
    </button>
  )
}

export function SavedGroup({
  entries,
  more,
  renaming,
  onRename,
  onRenamed,
  onOpen,
  onDelete,
}: {
  entries: SavedQuery[]
  more: boolean
  // The id of the one that is being renamed.
  renaming: number | null
  onRename: (entry: SavedQuery) => void
  onRenamed: () => void
  onOpen: (entry: SavedQuery) => void
  onDelete: (entry: SavedQuery) => void
}) {
  return (
    <CommandGroup
      heading={
        more
          ? strings.palette.shortened(strings.palette.saved)
          : strings.palette.saved
      }
    >
      {/* The form is beside the row, hidden and not removed: the row stays the
          selected one. Both are in one element, as cmdk reorders the children of
          a group by the rows in them. */}
      {entries.map((entry) => (
        <div key={entry.id} role="presentation">
          <CommandItem
            value={savedValue(entry)}
            className={renaming === entry.id ? "hidden" : undefined}
            onSelect={() => onOpen(entry)}
          >
            <Bookmark aria-hidden="true" />
            <span className="shrink-0">{entry.name}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-ps-muted">
              {entry.sql.replace(/\s+/g, " ").trim()}
            </span>
            <RowButton
              icon={Pencil}
              label={text.renameLabel(entry.name)}
              title={text.rename}
              className="hover:text-ps-text"
              onPress={() => onRename(entry)}
            />
            <RowButton
              icon={Trash2}
              label={text.deleteLabel(entry.name)}
              title={text.delete}
              className="hover:text-ps-err"
              onPress={() => onDelete(entry)}
            />
          </CommandItem>
          {renaming === entry.id && (
            <RenameForm entry={entry} onDone={onRenamed} />
          )}
        </div>
      ))}
    </CommandGroup>
  )
}
