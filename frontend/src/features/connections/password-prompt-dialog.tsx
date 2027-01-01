import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react"
import { flushSync } from "react-dom"
import { useMutation } from "@tanstack/react-query"
import {
  connections,
  toAppError,
  type AppError,
  type Credentials,
  type model,
} from "@/api"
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
import { withTrust } from "./ssh-trust"
import { useConnectionStore, type Missing } from "./store"

const text = strings.connections.password
const sshText = strings.connections.ssh

const NOTHING: Credentials = { password: "", sshSecret: "" }

// Asks for the secrets of the selected connection that the backend does not know
// (not saved, or the session they were typed in has ended): the password, the SSH
// password or passphrase, or both. It is mounted once, in the shell, and opens
// when the connection store asks for one.
//
// One request at a time: while one runs, the button and Enter do nothing. A
// wrong secret stays in the dialog with a message and an empty, focused field,
// and the other field keeps its value; closing the dialog leaves the connection
// selected and not connected, and the sidebar offers to open it again.
export function PasswordPromptDialog() {
  const passwordKey = useConnectionStore((s) => s.passwordKey)
  const missing = useConnectionStore((s) => s.missing)
  const open = useConnectionStore((s) => s.passwordOpen)
  const setOpen = useConnectionStore((s) => s.setPasswordOpen)
  const markActivated = useConnectionStore((s) => s.markActivated)
  const active = useActiveConnection()
  const connection =
    active && connectionKey(active) === passwordKey ? active : undefined
  const sshAuth = connection?.ssh?.auth

  const [creds, setCreds] = useState(NOTHING)
  // What Go asked for since the prompt opened, besides `missing`.
  const [extra, setExtra] = useState<Missing | null>(null)
  const asked = (["password", "ssh"] as const).filter(
    (field) => field === missing || field === extra,
  )
  // Under the field it is about, or under them all.
  const [message, setMessage] = useState<{
    about: Missing | "all"
    text: string
  } | null>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const sshInput = useRef<HTMLInputElement>(null)
  const inFlight = useRef(false)

  // A prompt that opens again starts empty.
  useEffect(() => {
    if (open) {
      setCreds(NOTHING)
      setMessage(null)
      setExtra(null)
    }
  }, [open, passwordKey, missing])

  function askAgain(about: Missing, wrong: string | null) {
    // Rendered at once: the field may be new, and it takes the focus.
    flushSync(() => {
      if (about !== missing) setExtra(about)
      setMessage(wrong === null ? null : { about, text: wrong })
      setCreds((now) => ({
        ...now,
        [about === "ssh" ? "sshSecret" : "password"]: "",
      }))
    })
    const input = about === "ssh" ? sshInput : passwordInput
    input.current?.focus()
  }

  function explain(app: AppError) {
    if (app.code === "AUTH_FAILED") return askAgain("password", text.wrong)
    if (app.code === "PASSWORD_REQUIRED") return askAgain("password", null)
    if (app.code === "SSH_SECRET_REQUIRED") return askAgain("ssh", null)
    // The agent has no secret to type again.
    if (app.code === "SSH_AUTH_FAILED" && sshAuth !== "agent") {
      return askAgain(
        "ssh",
        // For a key, Go says whether the passphrase or the key was refused.
        sshAuth === "key" ? app.message : sshText.prompt.wrongPassword,
      )
    }
    setMessage({ about: "all", text: app.message })
  }

  const { mutate, isPending } = useMutation({
    mutationFn: (variables: { key: string; creds: Credentials }) =>
      withTrust(
        () => connections.connect(variables.key, variables.creds),
        () => useConnectionStore.getState().passwordKey === variables.key,
      ),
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
      explain(toAppError(error))
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (inFlight.current || !passwordKey) return
    inFlight.current = true
    setMessage(null)
    mutate({ key: passwordKey, creds })
  }

  const asksPassword = asked.includes("password")
  const about = (field: Missing) =>
    message?.about === field ? message.text : null

  return (
    <Dialog
      open={open && connection !== undefined}
      onOpenChange={(next) => {
        if (!next && !isPending) setOpen(false)
      }}
    >
      <DialogContent
        className="sm:max-w-[440px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const input = passwordInput.current ?? sshInput.current
          input?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {asksPassword
              ? text.title
              : sshAuth === "key"
                ? sshText.prompt.passphraseTitle
                : sshText.prompt.passwordTitle}
          </DialogTitle>
          <DialogDescription>
            {connection &&
              asked.map((field) => describe(field, connection)).join(" ")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          {asksPassword && (
            <SecretField
              id="connection-password"
              label={text.label}
              ref={passwordInput}
              value={creds.password}
              onChange={(password) => setCreds((c) => ({ ...c, password }))}
              error={about("password")}
            />
          )}
          {asked.includes("ssh") && (
            <SecretField
              id="connection-ssh-secret"
              label={sshAuth === "key" ? sshText.passphrase : sshText.password}
              ref={sshInput}
              value={creds.sshSecret}
              onChange={(sshSecret) => setCreds((c) => ({ ...c, sshSecret }))}
              error={about("ssh")}
            />
          )}
          {message?.about === "all" && (
            <p role="alert" className="text-sm break-words text-ps-err">
              {message.text}
            </p>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => setOpen(false)}
            >
              {text.cancel}
            </Button>
            <Button type="submit" disabled={isPending}>
              {text.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function describe(field: Missing, { name, username, ssh }: model.Connection) {
  if (field === "password") return text.description(name, username)
  return ssh.auth === "key"
    ? sshText.prompt.passphrase(name, ssh.keyPath)
    : sshText.prompt.password(name, ssh.user, ssh.host)
}

function SecretField({
  id,
  label,
  value,
  onChange,
  error,
  ref,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  error: string | null
  ref: RefObject<HTMLInputElement | null>
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        ref={ref}
        type="password"
        autoComplete="current-password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error !== null}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-ps-err">
          {error}
        </p>
      )}
    </div>
  )
}
