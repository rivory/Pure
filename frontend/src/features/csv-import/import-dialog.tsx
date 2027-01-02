import { useEffect, useMemo, useRef } from "react"
import { FileUp } from "lucide-react"
import { useRegisterCommands } from "@/app/commands/use-register-commands"
import { activeTarget } from "@/features/relations/store"
import { browseTable } from "@/features/schema/schema-tree"
import { GuardDialog } from "@/features/sql/guard-dialog"
import { size } from "@/features/sql/results/format-cell"
import { useSlow } from "@/features/sql/results/result-view"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Dialog } from "@/shared/ui/dialog"
import { WindowContent } from "@/shared/ui/window"
import { ImportForm } from "./import-form"
import {
  backToForm,
  cancelImport,
  closeImport,
  openImport,
  refuseConfirm,
  startImport,
  useImportStore,
  type ImportJob,
  type ImportOutcome,
} from "./import-store"

const text = strings.csvImport

// The import of a CSV file, in one window: the form, then how far it is, then
// how it ended. Closing it while rows are copied hides it.
export function ImportDialog() {
  const { open, job, outcome, confirm, file } = useImportStore()
  const slow = useSlow(job !== null)
  const first = useRef<HTMLInputElement>(null)
  const form = !outcome && !slow

  useRegisterCommands(
    useMemo(
      () => [
        {
          id: "table.importCsv",
          group: "tabs" as const,
          title: strings.commands.importCsv.title,
          keywords: strings.commands.importCsv.keywords,
          icon: FileUp,
          enabled: () =>
            activeTarget() !== null || useImportStore.getState().job !== null,
          run: () => void openImport(),
        },
      ],
      [],
    ),
  )

  return (
    <>
      <Dialog
        open={open && confirm === null}
        onOpenChange={(next) => {
          if (!next) closeImport()
        }}
      >
        <WindowContent
          title={
            outcome
              ? outcome.kind === "done"
                ? text.done
                : text.failed
              : form
                ? text.title
                : text.importing(file?.name ?? "")
          }
          description={text.description}
          closable={false}
          className={form ? "h-[640px] sm:max-w-[760px]" : "sm:max-w-[480px]"}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            first.current?.focus()
          }}
          onEscapeKeyDown={(event) => {
            // The list of tables is open, and closes alone.
            if (first.current?.getAttribute("aria-expanded") !== "true") return
            event.preventDefault()
            first.current.blur()
            first.current.focus()
          }}
        >
          {form ? (
            <ImportForm first={first} />
          ) : outcome ? (
            <Outcome outcome={outcome} />
          ) : (
            job && <Progress job={job} />
          )}
        </WindowContent>
      </Dialog>
      <GuardDialog
        detail={confirm?.detail ?? null}
        production
        analyze={false}
        onCancel={refuseConfirm}
        onRun={() =>
          confirm && void startImport(confirm.target, confirm.columns, true)
        }
      />
    </>
  )
}

// The main button of a step, which takes the focus as the step appears.
function useFocused() {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return ref
}

function Progress({ job }: { job: ImportJob }) {
  const { rows, bytes, total, finishing } = job.progress
  const percent = total > 0 ? Math.floor((bytes / total) * 100) : 0
  const hide = useFocused()

  return (
    <div className="grid gap-4 px-6 pb-6">
      <p className="text-sm break-words text-ps-muted">
        {text.into(`${job.target.schema}.${job.target.table}`)}
      </p>
      {finishing ? (
        <div
          role="progressbar"
          aria-label={text.progress}
          className="ps-prog h-2 rounded"
        />
      ) : (
        <div
          role="progressbar"
          aria-label={text.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-2 overflow-hidden rounded bg-ps-raise"
        >
          <div
            className="h-full bg-ps-accent"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
      <p className="text-sm text-ps-muted tabular-nums">
        {finishing
          ? text.finishing(rows)
          : text.read(rows, size(bytes), size(total), percent)}{" "}
        {text.allOrNothing}
      </p>
      <div className="flex justify-between">
        <Button ref={hide} type="button" variant="ghost" onClick={closeImport}>
          {text.hide}
        </Button>
        <Button
          type="button"
          className="bg-ps-warn text-ps-onwarn hover:bg-ps-warn/90"
          disabled={job.cancelling}
          onClick={() => void cancelImport()}
        >
          {job.cancelling ? text.stopping : text.stop}
        </Button>
      </div>
    </div>
  )
}

function Outcome({ outcome }: { outcome: ImportOutcome }) {
  const action = useFocused()
  const close = (
    <Button type="button" variant="ghost" onClick={closeImport}>
      {strings.common.close}
    </Button>
  )

  if (outcome.kind === "failed") {
    const { code, message, detail } = outcome.error
    return (
      <div className="grid gap-4 px-6 pb-6">
        <div
          role="alert"
          className="grid max-h-60 gap-2 overflow-y-auto text-sm break-words"
        >
          <p className="text-ps-err">{message}</p>
          {detail && <p className="text-ps-text2">{detail}</p>}
          {/* A lost connection says itself what it left behind. */}
          {code !== "CONN_REFUSED" && <p>{text.nothing}</p>}
        </div>
        <div className="flex justify-between">
          {close}
          <Button ref={action} type="button" onClick={backToForm}>
            {text.back}
          </Button>
        </div>
      </div>
    )
  }

  const { target, rows, leftOut } = outcome
  return (
    <div className="grid gap-4 px-6 pb-6">
      <div role="status" className="grid gap-2 text-sm break-words">
        <p>{text.doneBody(rows, `${target.schema}.${target.table}`)}</p>
        {leftOut > 0 && <p className="text-ps-warn">{text.leftOut(leftOut)}</p>}
      </div>
      <div className="flex justify-between">
        {close}
        <Button
          ref={action}
          type="button"
          onClick={() => {
            closeImport()
            browseTable(
              target.connectionUuid,
              target.database,
              target.schema,
              target.table,
            )
          }}
        >
          {text.show}
        </Button>
      </div>
    </div>
  )
}
