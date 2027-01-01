import { Copy } from "lucide-react"
import { strings } from "@/shared/strings"
import { copy } from "@/shared/lib/copy"
import { cn } from "@/shared/lib/utils"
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

const small = "h-5 flex-none px-1.5 font-sans text-xs text-ps-muted"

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

  const id = shown.id
  const full = shown.full
  return (
    <>
      <span
        title={id}
        className={cn("min-w-0 truncate", shown.muted && "text-ps-muted")}
      >
        {shown.text}
      </span>
      {id && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-5 flex-none text-ps-muted opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
          aria-label={text.copyId(id)}
          onClick={() => void copy(id, text.copiedId)}
        >
          <Copy className="size-3" />
        </Button>
      )}
      {full !== undefined && (
        <Button
          type="button"
          variant="ghost"
          className={small}
          aria-label={text.expandValue(column, row)}
          onClick={() => onExpand({ column, row, value: full })}
        >
          {text.expand}
        </Button>
      )}
    </>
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
        <pre
          data-native-menu
          className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words font-mono text-xs"
        >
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
