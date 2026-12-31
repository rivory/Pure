import { useRef } from "react"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { discardTab, stagedCount, useStagedStore } from "./results/staged-store"

const text = strings.editing

// Asks before a run or the closing of a tab throws away changes that were staged
// and not applied. The focus starts on Keep editing.
export function DiscardDialog() {
  const asking = useStagedStore((s) => s.asking)
  const ask = useStagedStore((s) => s.ask)
  const keep = useRef<HTMLButtonElement>(null)

  return (
    <Dialog
      open={asking !== null}
      onOpenChange={(open) => {
        if (!open) ask(null)
      }}
    >
      <DialogContent
        role="alertdialog"
        className="sm:max-w-[425px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          keep.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {text.discardTitle(asking ? stagedCount(asking.tabId) : 0)}
          </DialogTitle>
          <DialogDescription>{text.discardBody}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            ref={keep}
            type="button"
            variant="outline"
            onClick={() => ask(null)}
          >
            {text.discardKeep}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              if (!asking) return
              ask(null)
              discardTab(asking.tabId)
              asking.then()
            }}
          >
            {text.discardConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
