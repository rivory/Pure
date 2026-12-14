import { Copy, X } from "lucide-react"
import { create } from "zustand"
import type { ResultSet } from "@/api"
import { copy } from "@/shared/lib/copy"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { copyText, describeCell, typeLabel } from "./format-cell"

const text = strings.sql

// Whether the panel of one row is shown. It stays as it was from one result to
// the next, until the app is closed.
export const useRowPanel = create<{
  open: boolean
  setOpen: (open: boolean) => void
}>()((set) => ({ open: false, setOpen: (open) => set({ open }) }))

export function RowDetailsButton() {
  const { open, setOpen } = useRowPanel()
  return (
    <Button
      type="button"
      variant="ghost"
      aria-pressed={open}
      className={cn("h-7 flex-none px-2 text-xs", open && "bg-ps-raise")}
      onClick={() => setOpen(!open)}
    >
      {text.rowDetails}
    </Button>
  )
}

// One row in full, a field under the other. It only reads.
export function RowPanel({
  set,
  row,
  number,
}: {
  set: ResultSet
  row: unknown[]
  // The number of the row, as in the gutter.
  number: number
}) {
  const close = () => useRowPanel.getState().setOpen(false)
  return (
    <aside
      aria-label={text.rowDetails}
      className="flex w-[clamp(240px,23vw,320px)] flex-none flex-col gap-3 overflow-auto border-l border-ps-line bg-ps-side px-4 py-3"
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{text.rowTitle(number)}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 text-ps-muted"
          aria-label={text.closeRowDetails}
          onClick={close}
        >
          <X className="size-3.5" />
        </Button>
      </div>
      {set.columns.map((column, i) => {
        const shown = describeCell(row[i], column.typeName)
        return (
          <div key={i} className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-xs">
              <span className="min-w-0 truncate">{column.name}</span>
              <span className="text-ps-muted">
                {typeLabel(column.typeName)}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="ml-auto size-5 flex-none text-ps-muted"
                aria-label={text.copyField(column.name)}
                onClick={() =>
                  void copy(copyText(row[i], column.typeName), text.copiedValue)
                }
              >
                <Copy className="size-3" />
              </Button>
            </div>
            <pre
              data-native-menu
              className={cn(
                "max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border border-ps-line bg-ps-bg px-2 py-1 font-mono text-xs",
                shown.muted && "text-ps-muted",
              )}
            >
              {shown.full ?? shown.text}
            </pre>
          </div>
        )
      })}
    </aside>
  )
}
