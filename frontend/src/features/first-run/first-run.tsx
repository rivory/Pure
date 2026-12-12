import { useEffect, useRef } from "react"
import { appWindow } from "@/api"
import { appCommands } from "@/app/commands/app-commands"
import { useRegisterCommands } from "@/app/commands/use-register-commands"
import { useUiStore } from "@/app/ui-store"
import { dragRegion } from "@/app/window-drag"
import { ConnectionForm } from "@/features/connections/connection-form"
import { SettingsDialog } from "@/features/settings/settings-dialog"
import { strings } from "@/shared/strings"
import { Socket } from "./socket"
import { ConnectingPanel, FailedPanel, ReadyPanel } from "./steps"
import { useFirstRun } from "./use-first-run"

// Welcome has no tabs, connections or search, so only the commands that make
// sense here are registered: Settings (Cmd/Ctrl+,) and the theme.
const firstRunCommands = appCommands.filter(
  (c) => c.id === "view.settings" || c.id === "view.theme",
)

// What the window shows when there is no saved connection: the form, then the
// steps of the first connection (connecting, failed or ready). The form stays
// mounted while the steps show, hidden, so that after a failure the user comes
// back to what they typed, password included.
export function FirstRun() {
  useRegisterCommands(firstRunCommands)
  const { step, submit, retry, back, open } = useFirstRun()
  const settingsOpen = useUiStore((s) => s.settingsOpen)
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen)

  // Back from a failure puts the cursor in the form again.
  const formRef = useRef<HTMLDivElement>(null)
  const wasForm = useRef(true)
  useEffect(() => {
    const isForm = step.kind === "form"
    if (isForm && !wasForm.current) {
      formRef.current?.querySelector<HTMLElement>("#host")?.focus()
    }
    wasForm.current = isForm
  }, [step.kind])

  async function handleDoubleClick() {
    try {
      await appWindow.titleBarDoubleClick()
    } catch (e) {
      console.error("Title bar double click failed", e)
    }
  }

  return (
    <div className="flex h-svh flex-col overflow-hidden bg-ps-bg text-ps-text">
      {/* The macOS title bar is hidden: this strip is what the user drags. */}
      <div
        className="h-11 flex-none"
        style={dragRegion}
        onDoubleClick={handleDoubleClick}
      />
      <main className="flex min-h-0 flex-1 overflow-y-auto">
        <div className="m-auto w-full max-w-xl px-6 py-8">
          <Socket className="mx-auto h-16 text-ps-text2" />
          <h1 className="mt-6 text-center text-display text-ps-text">
            {strings.firstRun.title}
          </h1>
          <p className="mt-2 text-center text-ps-text2">
            {strings.firstRun.intro}
          </p>

          <div ref={formRef} hidden={step.kind !== "form"}>
            <ConnectionForm
              mode="add"
              submitLabel={strings.firstRun.submit}
              pending={step.kind === "connecting"}
              onSubmit={(connection, password) =>
                void submit(connection, password)
              }
            />
          </div>

          {step.kind === "connecting" && (
            <ConnectingPanel phase={step.phase} host={step.host} />
          )}
          {step.kind === "failed" && (
            <FailedPanel
              error={step.error}
              saved={step.stage === "after-save" ? step.saved : undefined}
              onBack={back}
              onRetry={() => step.stage === "after-save" && retry(step.saved)}
              onOpenApp={() =>
                step.stage === "after-save" && open(step.saved, false)
              }
            />
          )}
          {step.kind === "ready" && (
            <ReadyPanel
              saved={step.saved}
              databases={step.databases}
              onOpen={() => open(step.saved, true)}
            />
          )}
        </div>
      </main>
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  )
}
