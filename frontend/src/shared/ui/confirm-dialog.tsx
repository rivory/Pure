import { useRef, type ReactNode } from "react"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"

// Asks before something is lost. The focus starts on the button that keeps it, so
// a reflex Enter loses nothing.
export function ConfirmDialog({
  open,
  title,
  description,
  cancel,
  confirm,
  busy = false,
  className = "sm:max-w-[480px]",
  children,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  description: string
  // The words of the two buttons.
  cancel: string
  confirm: string
  // It was confirmed, and is being done.
  busy?: boolean
  className?: string
  children?: ReactNode
  onCancel: () => void
  onConfirm: () => void
}) {
  const keep = useRef<HTMLButtonElement>(null)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel()
      }}
    >
      <DialogContent
        role="alertdialog"
        className={className}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          keep.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            ref={keep}
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onCancel}
          >
            {cancel}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={onConfirm}
          >
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
