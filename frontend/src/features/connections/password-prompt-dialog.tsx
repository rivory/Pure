import { useEffect, useRef, useState, type FormEvent } from "react"
import { useMutation } from "@tanstack/react-query"
import { connections, toAppError } from "@/api"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { strings } from "@/shared/strings"
import { useActiveConnection } from "./queries"
import { connectionKey } from "./connection-key"
import { useConnectionStore } from "./store"

// Asks for the password of the selected connection when the backend does not
// know it (not saved, or the session it was typed in has ended). It is mounted
// once, in the shell, and opens when the connection store asks for a password.
//
// One request at a time: while one runs, the button and Enter do nothing. A
// wrong password stays in the dialog with a message and an empty, focused field;
// closing it leaves the connection selected and not connected, and the sidebar
// offers to open it again.
export function PasswordPromptDialog() {
  const passwordKey = useConnectionStore((s) => s.passwordKey)
  const open = useConnectionStore((s) => s.passwordOpen)
  const setOpen = useConnectionStore((s) => s.setPasswordOpen)
  const markActivated = useConnectionStore((s) => s.markActivated)
  const active = useActiveConnection()
  const connection =
    active && connectionKey(active) === passwordKey ? active : undefined

  const [password, setPassword] = useState("")
  const [message, setMessage] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const inFlight = useRef(false)

  // A prompt that opens again starts empty.
  useEffect(() => {
    if (open) {
      setPassword("")
      setMessage(null)
    }
  }, [open, passwordKey])

  const { mutate, isPending } = useMutation({
    mutationFn: (variables: { key: string; password: string }) =>
      connections.connect(variables.key, variables.password),
    // Failures are shown here, in the dialog, not as toasts.
    meta: { silent: true },
    onSuccess: (_result, { key }) => {
      inFlight.current = false
      // The user may have moved to another connection meanwhile.
      if (useConnectionStore.getState().passwordKey === key) markActivated(key)
    },
    onError: (error, { key }) => {
      inFlight.current = false
      if (useConnectionStore.getState().passwordKey !== key) return
      const app = toAppError(error)
      setMessage(
        app.code === "AUTH_FAILED"
          ? strings.connections.password.wrong
          : app.message,
      )
      setPassword("")
      input.current?.focus()
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (inFlight.current || !passwordKey) return
    inFlight.current = true
    setMessage(null)
    mutate({ key: passwordKey, password })
  }

  return (
    <Dialog
      open={open && connection !== undefined}
      onOpenChange={(next) => {
        if (!next && !isPending) setOpen(false)
      }}
    >
      <DialogContent
        className="sm:max-w-[425px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          input.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{strings.connections.password.title}</DialogTitle>
          <DialogDescription>
            {strings.connections.password.description(
              connection?.name ?? "",
              connection?.username ?? "",
            )}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="connection-password">
              {strings.connections.password.label}
            </Label>
            <Input
              id="connection-password"
              ref={input}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={message !== null}
              aria-describedby={
                message ? "connection-password-error" : undefined
              }
            />
            {message && (
              <p
                id="connection-password-error"
                role="alert"
                className="text-sm text-ps-err"
              >
                {message}
              </p>
            )}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => setOpen(false)}
            >
              {strings.connections.password.cancel}
            </Button>
            <Button type="submit" disabled={isPending}>
              {strings.connections.password.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
