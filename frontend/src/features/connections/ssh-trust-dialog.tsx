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
import { useTrustStore } from "./ssh-trust"

const text = strings.connections.ssh.trust

// Asks whether a new SSH server is the right one (see withTrust). It is mounted
// once per view. The focus is on Cancel, so that Enter does not trust a server
// nobody looked at.
export function SSHTrustDialog() {
  const host = useTrustStore((s) => s.questions[0]?.host)
  const answer = useTrustStore((s) => s.answer)
  const cancel = useRef<HTMLButtonElement>(null)

  if (!host) return null
  return (
    <Dialog open onOpenChange={(open) => !open && answer(false)}>
      <DialogContent
        className="sm:max-w-[480px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          cancel.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle className="break-words">
            {text.title(host.address)}
          </DialogTitle>
          <DialogDescription>{text.description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1 rounded-md border border-ps-line bg-ps-raise px-3 py-2 text-sm">
          <code className="select-text break-all font-mono text-xs leading-5">
            {host.fingerprint}
          </code>
          <span className="text-ps-text2">{text.keyType(host.keyType)}</span>
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            ref={cancel}
            type="button"
            variant="outline"
            onClick={() => answer(false)}
          >
            {text.cancel}
          </Button>
          <Button type="button" onClick={() => answer(true)}>
            {text.accept}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
