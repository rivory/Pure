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

const text = strings.sql

// Asks before a script that changes data in bulk (UPDATE or DELETE without
// WHERE, TRUNCATE, DROP) runs. The server refused it with CONFIRM_REQUIRED and
// said why, one line per statement. The focus starts on Cancel, so a reflex
// Enter runs nothing. `detail` is those lines; null keeps the dialog closed. It
// also asks before a write runs to be measured, which is then rolled back.
export function GuardDialog({
  detail,
  production,
  analyze,
  onCancel,
  onRun,
}: {
  detail: string | null
  // The connection is marked as production.
  production: boolean
  analyze: boolean
  onCancel: () => void
  onRun: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)

  return (
    <Dialog
      open={detail !== null}
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      <DialogContent
        role="alertdialog"
        className="sm:max-w-[480px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          cancel.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {analyze
              ? production
                ? text.plan.confirmProductionTitle
                : text.plan.confirmTitle
              : production
                ? text.confirmProductionTitle
                : text.confirmTitle}
          </DialogTitle>
          <DialogDescription>
            {analyze ? text.plan.confirmBody : text.confirmBody}
          </DialogDescription>
        </DialogHeader>
        {detail && (
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-lg border border-ps-line bg-ps-bg px-4 py-3 font-mono text-sm text-ps-text">
            {detail}
          </pre>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            ref={cancel}
            type="button"
            variant="outline"
            onClick={onCancel}
          >
            {text.confirmCancel}
          </Button>
          <Button type="button" variant="destructive" onClick={onRun}>
            {analyze ? text.plan.confirmRun : text.confirmRun}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
