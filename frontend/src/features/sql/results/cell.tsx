import { Copy } from "lucide-react"
import { strings } from "@/shared/strings"
import { toastSuccess } from "@/shared/toast"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { describeCell } from "./format-cell"

const text = strings.sql

export interface Expanded {
  column: string
  row: number
  value: string
}

async function copy(value: string, done: string) {
  try {
    await navigator.clipboard.writeText(value)
    toastSuccess(done)
  } catch {
    // No clipboard: the value is on screen.
  }
}

const small = "h-5 px-1.5 font-sans text-xs text-ps-muted"

// What one cell shows of its value.
export function Cell({
  value,
  typeName,
  column,
  row,
  onExpand,
}: {
  value: unknown
  typeName: string
  column: string
  row: number
  onExpand: (expanded: Expanded) => void
}) {
  const shown = describeCell(value, typeName)

  if (shown.id) {
    const id = shown.id
    return (
      <span className="inline-flex items-center gap-1">
        <span title={id}>{shown.text}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-5 text-ps-muted"
          aria-label={text.copyId(id)}
          onClick={() => void copy(id, text.copiedId)}
        >
          <Copy className="size-3" />
        </Button>
      </span>
    )
  }

  const full = shown.full
  if (full === undefined) {
    return (
      <span className={shown.muted ? "text-ps-muted" : undefined}>
        {shown.text}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1">
      <span className="max-w-80 truncate">{shown.text}</span>
      <Button
        type="button"
        variant="ghost"
        className={small}
        aria-label={text.expandValue(column, row)}
        onClick={() => onExpand({ column, row, value: full })}
      >
        {text.expand}
      </Button>
    </span>
  )
}

// A value shown whole, to read and to copy.
export function ValueDialog({
  expanded,
  onClose,
}: {
  expanded: Expanded | null
  onClose: () => void
}) {
  return (
    <Dialog
      open={expanded !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>
            {expanded && text.valueTitle(expanded.column, expanded.row)}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {text.valueDescription}
          </DialogDescription>
        </DialogHeader>
        <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words font-mono text-xs">
          {expanded?.value}
        </pre>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              expanded && void copy(expanded.value, text.copiedValue)
            }
          >
            {text.copyValue}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
