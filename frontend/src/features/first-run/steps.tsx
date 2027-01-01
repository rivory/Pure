import type { AppError, model } from "@/api"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import type { Phase, Step, Target } from "./use-first-run"

const text = strings.firstRun
const sshText = strings.connections.ssh.firstRun

type Mark = "pending" | "run" | "ok" | "fail"

// The glyph of a step. A ring that turns (full) or pulses (calm) stands for the
// step in progress, a check for a step done, a cross for the step that failed.
function StepMark({ mark }: { mark: Mark }) {
  const glyph = { pending: "○", run: "›", ok: "✓", fail: "✕" }[mark]
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-block h-5 text-center",
        mark === "pending" && "text-ps-muted",
        mark === "run" && "fr-mark-run text-transparent",
        mark === "ok" && "fr-mark-ok text-ps-ok",
        mark === "fail" && "text-ps-err",
      )}
    >
      {glyph}
    </span>
  )
}

const PHASES: Phase[] = ["saving", "activating", "reading"]

// The three rows and their marks, for a step of the flow. A row before the
// current one is done, the current one runs (or failed), the ones after wait.
function rowMarks(step: Step): [Mark, Mark, Mark] {
  let current = 0
  let failed = false
  if (step.kind === "connecting") current = PHASES.indexOf(step.phase)
  else if (step.kind === "failed") {
    failed = true
    current = step.stage === "add" ? 0 : step.phase === "activating" ? 1 : 2
  } else if (step.kind === "ready") current = 3

  return [0, 1, 2].map((i): Mark => {
    if (i < current) return "ok"
    if (i === current) return failed ? "fail" : "run"
    return "pending"
  }) as [Mark, Mark, Mark]
}

function Rows({
  step,
  target,
  error,
}: {
  step: Step
  target: Target
  error?: AppError
}) {
  const marks = rowMarks(step)
  const rows = [
    target.ssh
      ? sshText.add(target.host, target.ssh, target.username)
      : text.connecting.rows.add(target.host, target.username),
    text.connecting.rows.open(target.database),
    text.connecting.rows.read,
  ]
  return (
    <ol className="m-0 flex list-none flex-col p-0">
      {rows.map((label, i) => (
        <li
          key={label}
          className="fr-step grid grid-cols-[20px_minmax(0,1fr)] gap-3 border-b border-ps-line py-3"
        >
          <StepMark mark={marks[i]} />
          <span
            className={
              marks[i] === "pending" ? "text-ps-muted" : "text-ps-text"
            }
          >
            {label}
            {marks[i] === "fail" && error && (
              <span className="block text-ps-err">{error.message}</span>
            )}
          </span>
        </li>
      ))}
    </ol>
  )
}

export function ConnectingPanel({
  step,
  onCancel,
}: {
  step: Extract<Step, { kind: "connecting" }>
  onCancel: () => void
}) {
  return (
    <div className="grid w-[480px] max-w-full gap-1">
      <h2 className="text-xl font-medium text-ps-text">
        {text.connecting.title}
      </h2>
      <div role="status">
        <Rows step={step} target={step.target} />
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button type="button" variant="outline" onClick={onCancel}>
          {text.connecting.cancel}
          <kbd className="rounded border border-current px-1 font-mono text-xs">
            esc
          </kbd>
        </Button>
        <span className="text-xs text-ps-muted">
          {step.target.ssh ? sshText.giveUp : text.connecting.giveUp}
        </span>
      </div>
    </div>
  )
}

function hintFor(error: AppError): string | null {
  // The messages of a server that refuses TLS and of one that does not answer
  // already say what to check.
  switch (error.code) {
    case "AUTH_FAILED":
      return text.failed.hints.authFailed
    case "CONN_REFUSED":
      return error.message.includes("Check the host")
        ? null
        : text.failed.hints.connRefused
    case "TLS":
      return error.message.includes("Advanced") ? null : text.failed.hints.tls
    case "SSH_AUTH_FAILED":
    case "SSH_SECRET_REQUIRED":
    case "SSH_FAILED":
      return sshText.checkAdvanced
    default:
      return null
  }
}

export function FailedPanel({
  step,
  onCheckPassword,
  onBack,
  onStartOver,
  onRetry,
  onOpenApp,
}: {
  step: Extract<Step, { kind: "failed" }>
  onCheckPassword: () => void
  onBack: () => void
  onStartOver: () => void
  onRetry: () => void
  onOpenApp: () => void
}) {
  const { error } = step
  const hint = hintFor(error)
  const saved = step.stage === "after-save"
  const title = saved
    ? text.failed.afterSaveTitle
    : error.code === "AUTH_FAILED" || error.code === "SSH_AUTH_FAILED"
      ? text.failed.signInTitle
      : text.failed.connectTitle

  return (
    <div className="grid w-[480px] max-w-full gap-1">
      <h2 className="text-xl font-medium text-ps-text">{title}</h2>
      <div role="alert" className="fr-alert grid gap-1">
        <Rows step={step} target={step.target} error={error} />
        {error.detail && <p className="text-ps-text2">{error.detail}</p>}
        {hint && <p className="text-ps-text2">{hint}</p>}
        {saved && <p className="text-ps-text2">{text.failed.afterSaveNote}</p>}
      </div>
      <div className="mt-3 flex gap-2">
        {saved ? (
          <>
            <Button type="button" onClick={onRetry} autoFocus>
              {strings.common.tryAgain}
            </Button>
            <Button type="button" variant="ghost" onClick={onOpenApp}>
              {text.failed.openApp}
            </Button>
          </>
        ) : (
          <>
            {error.code === "AUTH_FAILED" ? (
              <Button type="button" onClick={onCheckPassword} autoFocus>
                {text.failed.checkPassword}
              </Button>
            ) : (
              <Button type="button" onClick={onBack} autoFocus>
                {text.failed.backToForm}
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={onStartOver}>
              {text.failed.startOver}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

const SHOWN_TABLES = 8

// The tables of the database the connection opened, from the snapshot the flow
// read: the first few, arriving in turn.
export function ReadyPanel({
  saved,
  tables,
  onStart,
}: {
  saved: model.Connection
  tables: Array<string>
  onStart: () => void
}) {
  const shown = tables.slice(0, SHOWN_TABLES)

  return (
    <div className="grid w-[480px] max-w-full gap-3">
      <h2 className="text-xl font-medium text-ps-text">
        {text.ready.title(saved.name)}
      </h2>
      <p className="text-ps-text2">
        {tables.length === 0 ? text.ready.noTables : text.ready.intro}
      </p>
      {shown.length > 0 && (
        <ul
          role="status"
          className="m-0 flex list-none flex-col p-0 font-mono text-sm"
        >
          {shown.map((table, i) => (
            <li
              key={table}
              style={{ animationDelay: `${500 + i * 450}ms` }}
              className="fr-step grid grid-cols-[20px_minmax(0,1fr)] gap-3 border-b border-ps-line py-2"
            >
              <StepMark mark="ok" />
              <span className="truncate text-ps-text">{table}</span>
            </li>
          ))}
          {tables.length > shown.length && (
            <li
              style={{ animationDelay: `${500 + shown.length * 450}ms` }}
              className="fr-step py-2 text-ps-muted"
            >
              {text.ready.more(tables.length - shown.length)}
            </li>
          )}
        </ul>
      )}
      <div>
        <Button type="button" onClick={onStart} autoFocus>
          {text.ready.start}
        </Button>
      </div>
    </div>
  )
}
