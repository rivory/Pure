import { create } from "zustand"
import {
  csvImport,
  jobEvents,
  query,
  toAppError,
  type AppError,
  type CsvFile,
  type CsvOptions,
  type CsvProgress,
  type CsvTarget,
} from "@/api"
import { activeTarget } from "@/features/relations/store"
import { strings } from "@/shared/strings"
import { toastFailure, toastInfo, toastSuccess } from "@/shared/toast"

const text = strings.csvImport

// One import at a time. The state is here and not in the window, which can be
// hidden while the rows are copied.

export interface ImportJob {
  id: string
  target: CsvTarget
  columns: string[]
  progress: CsvProgress
  cancelling: boolean
}

export type ImportOutcome =
  | { kind: "done"; target: CsvTarget; rows: number; leftOut: number }
  | { kind: "failed"; error: AppError }

interface ImportState {
  // The window is on screen. An import goes on without it.
  open: boolean
  // The file dialog of the system is open.
  choosing: boolean
  // The database the tab on screen had when the window opened.
  source: { connectionId: string; database: string } | null
  file: CsvFile | null
  options: CsvOptions | null
  // Null until the user chooses: the window starts with the table of the tab.
  table: { schema: string; table: string } | null
  // The columns chosen by hand, by their place in the file.
  picks: Record<number, string>
  job: ImportJob | null
  outcome: ImportOutcome | null
  // It ended while the window was hidden.
  unseen: boolean
  // What a production connection asks about: the statement, and the import.
  confirm: { detail: string; target: CsvTarget; columns: string[] } | null
}

const empty: ImportState = {
  open: false,
  choosing: false,
  source: null,
  file: null,
  options: null,
  table: null,
  picks: {},
  job: null,
  outcome: null,
  unseen: false,
  confirm: null,
}

export const useImportStore = create<ImportState>(() => empty)

const { setState: set, getState: get } = useImportStore

// What the menu and the palette run: it asks for a file, or shows the import
// going on, or how the last one ended if nobody has seen it.
export async function openImport(): Promise<void> {
  const { job, unseen, open, choosing } = get()
  if (open || choosing) return
  if (job || unseen) {
    set({ open: true, unseen: false })
    return
  }
  const target = activeTarget()
  if (!target) return
  const { connectionId, database } = target
  set(empty)
  if (await chooseFile())
    set({ open: true, source: { connectionId, database } })
}

// chooseFile resolves with whether there is a new file. The table stays, the
// columns are matched again.
export async function chooseFile(): Promise<boolean> {
  if (get().choosing) return false
  set({ choosing: true })
  try {
    const file = await csvImport.chooseFile()
    if (!file) return false
    set({ file, options: file.options, picks: {} })
    return true
  } catch (e) {
    toastFailure(text.chooseFailed, toAppError(e).message)
    return false
  } finally {
    set({ choosing: false })
  }
}

export const setImportOptions = (patch: Partial<CsvOptions>) =>
  set(({ options, picks }) => ({
    options: options && { ...options, ...patch },
    // Other columns, but for what NULL is.
    picks: Object.keys(patch).every((key) => key === "null") ? picks : {},
  }))

export const setImportTable = (schema: string, table: string) =>
  set({ table: { schema, table }, picks: {} })

export const setPicks = (picks: Record<number, string>) => set({ picks })

// Closing the window only hides an import that goes on. The rest is forgotten
// when the window opens again, so that it does not change while it fades.
export const closeImport = () => set({ open: false, unseen: false })

export const backToForm = () => set({ outcome: null })
export const refuseConfirm = () => set({ confirm: null })

export async function startImport(
  target: CsvTarget,
  columns: string[],
  confirmed = false,
): Promise<void> {
  const { file, options, job } = get()
  if (!file || !options || job) return

  const id = query.newRunId()
  const progress: CsvProgress = {
    rows: 0,
    bytes: 0,
    total: file.size,
    finishing: false,
    leftOut: 0,
  }
  set({
    job: { id, target, columns, progress, cancelling: false },
    outcome: null,
    confirm: null,
    // So that Back finds it, whatever tab is on screen then.
    table: { schema: target.schema, table: target.table },
  })

  // Before the call: a short import ends before it is back.
  const stop = jobEvents<CsvProgress>(id, {
    onProgress: (p) => patchJob(id, { progress: p }),
    onDone: () => end(null),
    onError: (error) => end(error),
  })
  const end = (error: AppError | null) => {
    stop()
    finish(id, error)
  }
  try {
    await csvImport.start(id, file.token, {
      target,
      options,
      columns,
      confirmed,
    })
  } catch (e) {
    end(toAppError(e))
  }
}

const patchJob = (id: string, patch: Partial<ImportJob>) =>
  set(({ job }) => (job?.id === id ? { job: { ...job, ...patch } } : {}))

function finish(id: string, error: AppError | null): void {
  const { job, open, file } = get()
  if (job?.id !== id) return

  if (error?.code === "CONFIRM_PRODUCTION") {
    const { target, columns } = job
    const detail = error.detail ?? ""
    set({ job: null, open: true, confirm: { detail, target, columns } })
  } else if (error?.code === "CANCELLED") {
    toastInfo(text.cancelled)
    set({ job: null })
  } else if (error) {
    set({ job: null, outcome: { kind: "failed", error }, unseen: !open })
    if (!open) toastFailure(text.failed, error.message)
  } else {
    const { rows, leftOut } = job.progress
    set({
      job: null,
      outcome: { kind: "done", target: job.target, rows, leftOut },
    })
    if (open) return
    toastSuccess(text.doneToast(rows, file?.name ?? "", job.target.table))
    if (leftOut > 0) toastInfo(text.leftOut(leftOut))
  }
}

// cancelImport asks the import to stop. It ends with its CANCELLED error, or done
// when the rows were being saved already.
export async function cancelImport(): Promise<void> {
  const { job } = get()
  if (!job || job.cancelling) return
  patchJob(job.id, { cancelling: true })
  try {
    await csvImport.cancel(job.id)
  } catch (e) {
    if (toAppError(e).code === "NOT_FOUND") return
    patchJob(job.id, { cancelling: false })
    toastFailure(text.failed, toAppError(e).message)
  }
}
