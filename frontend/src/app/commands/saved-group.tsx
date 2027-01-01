import { Bookmark, Pencil, Trash2, type LucideIcon } from "lucide-react"
import type { SavedQuery } from "@/api"
import { oneLine } from "@/features/sql/past-runs"
import { RenameForm } from "@/features/sql/rename-form"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { CommandGroup, CommandItem } from "@/shared/ui/command"

const text = strings.sql.saved

export const SAVED_VALUE = "saved:"

export const savedValue = (entry: SavedQuery) => SAVED_VALUE + entry.id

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
              {oneLine(entry.sql)}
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
