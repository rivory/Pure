import { useCallback, useEffect, useRef, useState } from "react"
import { appWindow } from "@/api"
import { appCommands } from "@/app/commands/app-commands"
import { useRegisterCommands } from "@/app/commands/use-register-commands"
import { useUiStore } from "@/app/ui-store"
import { dragRegion } from "@/app/window-drag"
import {
  ConnectionForm,
  type ConnectionFormHandle,
} from "@/features/connections/connection-form"
import { SSHTrustDialog } from "@/features/connections/ssh-trust-dialog"
import { SettingsDialog } from "@/features/settings/settings-dialog"
import { strings } from "@/shared/strings"
import type { Screen } from "./figure/drawing"
import { Figure } from "./figure/figure"
import { ConnectingPanel, FailedPanel, ReadyPanel } from "./steps"
import { useFirstRun } from "./use-first-run"
import { SkippedText, WelcomeText } from "./welcome"

const text = strings.firstRun

// Welcome has no tabs, connections or search, so only the commands that make
// sense here are registered: Settings (Cmd/Ctrl+,) and the theme.
const firstRunCommands = appCommands.filter(
  (c) => c.id === "view.settings" || c.id === "view.theme",
)

type Page = "welcome" | "skipped" | "details"

// What the window shows when there is no saved connection: Welcome with its
// figure, then the details form, then the steps of the first connection
// (connecting, failed or ready). The form stays mounted while the steps show,
// hidden, so that after a failure the user comes back to what they typed.
export function FirstRun() {
  useRegisterCommands(firstRunCommands)
  const { step, submit, retry, back, open } = useFirstRun()
  const settingsOpen = useUiStore((s) => s.settingsOpen)
  const settingsSection = useUiStore((s) => s.settingsSection)
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen)

  const [page, setPage] = useState<Page>("welcome")
  const [held, setHeld] = useState(false)
  const [filled, setFilled] = useState(0)
  const [passwordRefused, setPasswordRefused] = useState(false)
  const form = useRef<ConnectionFormHandle>(null)
  const formBox = useRef<HTMLDivElement>(null)

  const screen: Screen =
    step.kind === "form"
      ? page
      : step.kind === "connecting"
        ? "connecting"
        : step.kind === "failed"
          ? "failed"
          : "ready"
  const free = screen === "welcome" || screen === "skipped"

  const hold = useCallback(() => setHeld(true), [])
  const release = useCallback(() => setHeld(false), [])
  const goDetails = useCallback(() => {
    setHeld(false)
    setPage("details")
  }, [])

  // Cmd/Ctrl+N adds a connection from Welcome; Esc cancels while connecting.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        free &&
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        e.key.toLowerCase() === "n"
      ) {
        e.preventDefault()
        goDetails()
      } else if (e.key === "Escape" && step.kind === "connecting") {
        back()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [free, goDetails, step.kind, back])

  // The details form takes the cursor when it appears, and again on the way
  // back from a failure.
  useEffect(() => {
    if (screen === "details") {
      formBox.current?.querySelector<HTMLElement>("#host")?.focus()
    }
  }, [screen])

  function checkPassword() {
    back()
    setPage("details")
    setPasswordRefused(true)
    setTimeout(() => form.current?.focusPassword(), 0)
  }

  function startOver() {
    back()
    setPasswordRefused(false)
    setPage("welcome")
  }

  async function handleDoubleClick() {
    try {
      await appWindow.titleBarDoubleClick()
    } catch (e) {
      console.error("Title bar double click failed", e)
    }
  }

  const lit =
    step.kind === "connecting"
      ? ["saving", "activating", "reading"].indexOf(step.phase)
      : step.kind === "ready"
        ? 2
        : -1

  return (
    <div className="flex h-svh flex-col overflow-hidden bg-ps-bg text-ps-text">
      {/* The macOS title bar is hidden: this strip is what the user drags. */}
      <div
        className="h-11 flex-none"
        style={dragRegion}
        onDoubleClick={handleDoubleClick}
      />
      <main className="flex min-h-0 flex-1 overflow-y-auto">
        <div
          className={
            free
              ? "m-auto flex flex-col items-center gap-4 px-6 py-8"
              : "m-auto flex flex-row items-center gap-12 px-6 py-5"
          }
        >
          <Figure
            screen={screen}
            held={held}
            filled={filled}
            lit={lit}
            width={free ? (screen === "welcome" ? 540 : 380) : 480}
          />

          {screen === "welcome" && (
            <WelcomeText
              onAdd={goDetails}
              onSkip={() => setPage("skipped")}
              onHold={hold}
              onRelease={release}
            />
          )}
          {screen === "skipped" && (
            <SkippedText onAdd={goDetails} onHold={hold} onRelease={release} />
          )}

          <div
            ref={formBox}
            hidden={screen !== "details"}
            className="grid w-[480px] max-w-full gap-3"
          >
            <h2 className="text-xl font-medium text-ps-text">
              {text.details.title}
            </h2>
            <ConnectionForm
              ref={form}
              mode="add"
              layout="stacked"
              submitLabel={text.details.submit}
              pending={step.kind === "connecting"}
              onBack={() => setPage("welcome")}
              onFilledChange={setFilled}
              passwordError={
                passwordRefused ? text.details.passwordRefused : undefined
              }
              onSubmit={(connection, creds) => {
                setPasswordRefused(false)
                void submit(connection, creds)
              }}
            />
          </div>

          {step.kind === "connecting" && (
            <ConnectingPanel step={step} onCancel={back} />
          )}
          {step.kind === "failed" && (
            <FailedPanel
              step={step}
              onCheckPassword={checkPassword}
              onBack={back}
              onStartOver={startOver}
              onRetry={() => step.stage === "after-save" && retry(step.saved)}
              onOpenApp={() =>
                step.stage === "after-save" && open(step.saved, false)
              }
            />
          )}
          {step.kind === "ready" && (
            <ReadyPanel
              saved={step.saved}
              tables={step.tables}
              onStart={() => open(step.saved, true)}
            />
          )}
        </div>
      </main>
      <SSHTrustDialog />
      <SettingsDialog
        section={settingsSection}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
      />
    </div>
  )
}
