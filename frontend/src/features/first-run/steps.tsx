import { Loader2 } from "lucide-react"
import type { AppError, model } from "@/api"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import type { Phase } from "./use-first-run"

const text = strings.firstRun

// Every panel fades in; with the motion setting on "reduced" the stylesheet
// takes the movement out.
const PANEL = "animate-in fade-in-0 duration-200 grid gap-4 py-6"

export function ConnectingPanel({
  phase,
  host,
}: {
  phase: Phase
  host: string
}) {
  const label =
    phase === "saving" ? text.connecting.saving(host) : text.connecting[phase]

  return (
    <div role="status" className={PANEL}>
      <div className="flex items-center gap-3 text-ps-text">
        <Loader2 className="size-5 animate-spin text-ps-text2" aria-hidden />
        <p>{label}…</p>
      </div>
    </div>
  )
}

function hintFor(error: AppError): string | null {
  switch (error.code) {
    case "AUTH_FAILED":
      return text.failed.hints.authFailed
    case "CONN_REFUSED":
      return text.failed.hints.connRefused
    case "TLS":
      // The message of a server that refuses TLS already says what to change.
      return error.message.includes("Advanced") ? null : text.failed.hints.tls
    default:
      return null
  }
}

export function FailedPanel({
  error,
  saved,
  onBack,
  onRetry,
  onOpenApp,
}: {
  error: AppError
  // Set when the connection was saved and a later step failed.
  saved?: model.Connection
  onBack: () => void
  onRetry: () => void
  onOpenApp: () => void
}) {
  const hint = hintFor(error)

  return (
    <div role="alert" className={PANEL}>
      <h2 className="text-base font-medium text-ps-text">
        {saved ? text.failed.afterSaveTitle : text.failed.addTitle}
      </h2>
      <p className="text-ps-text">{error.message}</p>
      {error.detail && <p className="text-ps-text2">{error.detail}</p>}
      {hint && <p className="text-ps-text2">{hint}</p>}
      {saved && <p className="text-ps-text2">{text.failed.afterSaveNote}</p>}
      <div className="flex gap-2">
        {saved ? (
          <>
            <Button type="button" onClick={onRetry} autoFocus>
              {strings.common.tryAgain}
            </Button>
            <Button type="button" variant="outline" onClick={onOpenApp}>
              {text.failed.openApp}
            </Button>
          </>
        ) : (
          <Button type="button" onClick={onBack} autoFocus>
            {text.failed.back}
          </Button>
        )}
      </div>
    </div>
  )
}

export function ReadyPanel({
  saved,
  databases,
  onOpen,
}: {
  saved: model.Connection
  databases: Array<model.Database>
  onOpen: () => void
}) {
  return (
    <div role="status" className={PANEL}>
      <h2 className="text-base font-medium text-ps-text">{text.ready.title}</h2>
      <p className="text-ps-text2">
        {text.ready.summary(saved.name, databases.length)}
      </p>
      <div>
        <Button type="button" onClick={onOpen} autoFocus>
          {text.ready.open}
        </Button>
      </div>
    </div>
  )
}
