import { useRef } from "react"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { strings } from "@/shared/strings"

const text = strings.sql.txClose

// Asks before a tab with an open transaction is closed: closing rolls it back.
// The focus starts on Keep open, so a reflex Enter loses nothing. `tabTitle` is
// the tab asked about; null keeps the dialog closed.
export function TxCloseDialog({
  tabTitle,
  onKeep,
  onRollback,
}: {
  tabTitle: string | null
  onKeep: () => void
  onRollback: () => void
}) {
  const keep = useRef<HTMLButtonElement>(null)

  return (
    <Dialog
      open={tabTitle !== null}
      onOpenChange={(open) => {
        if (!open) onKeep()
      }}
    >
      <DialogContent
        className="sm:max-w-[425px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          keep.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{text.title}</DialogTitle>
          <DialogDescription>
            {text.description(tabTitle ?? "")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button ref={keep} type="button" variant="outline" onClick={onKeep}>
            {text.keep}
          </Button>
          <Button type="button" variant="destructive" onClick={onRollback}>
            {text.rollback}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
