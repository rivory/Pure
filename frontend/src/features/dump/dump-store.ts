import { create } from "zustand"
import {
  dump,
  jobEvents,
  query,
  toAppError,
  type AppError,
  type DumpProgress,
  type DumpSpec,
} from "@/api"
import { strings } from "@/shared/strings"
import { toastFailure, toastInfo, toastSuccess } from "@/shared/toast"

const text = strings.dump

// The dumps, one at a time. The state is here and not in the window, which can be
// closed while the file is written.

// The database to dump, "" for the connection's own.
export interface DumpTarget {
  connectionId: string
  database: string
}

// What is chosen in the window. content and format stay for the next dump.
export type DumpDraft = Pick<
  DumpSpec,
  "scope" | "schemas" | "tables" | "content" | "format"
>

export interface DumpJob {
  id: string
  // The name of the database.
  name: string
  path: string
  file: string
  folder: string
  restore: string
  draft: DumpDraft
  progress: DumpProgress
  status: "running" | "done" | "failed" | "cancelled"
  cancelling: boolean
  error: AppError | null
}

interface DumpState {
  target: DumpTarget | null
  open: boolean
  draft: DumpDraft
  // From the button to the end of the save dialog of the system.
  starting: boolean
  // The dump going on, or the last one until its end was seen.
  job: DumpJob | null
}

export const useDumpStore = create<DumpState>(() => ({
  target: null,
  open: false,
  draft: {
    scope: "database",
    schemas: [],
    tables: [],
    content: "all",
    format: "plain",
  },
  starting: false,
  job: null,
}))

const { setState: set, getState: get } = useDumpStore

export const setDraft = (patch: Partial<DumpDraft>) =>
  set(({ draft }) => ({ draft: { ...draft, ...patch } }))

const patchJob = (id: string, patch: Partial<DumpJob>) =>
  set(({ job }) => (job?.id === id ? { job: { ...job, ...patch } } : {}))

// openDump opens the window for a database, or shows the dump there is.
export function openDump(target: DumpTarget | null): void {
  const { open, job } = get()
  if (open) return
  if (job) set({ open: true })
  else if (target) {
    set({ open: true, target })
    setDraft({ scope: "database", schemas: [], tables: [] })
  }
}

// closeDump closes the window. A dump that is going on continues.
export function closeDump(): void {
  const { starting, job } = get()
  if (starting) return
  set({ open: false, job: job?.status === "running" ? job : null })
}

// backToDraft leaves the end of a dump for the choices it was made with.
export function backToDraft(): void {
  if (get().job?.status !== "running") set({ job: null })
}

// startDump asks where to save and begins to write.
export async function startDump(name: string): Promise<void> {
  const { starting, job, target, draft } = get()
  if (starting || job || !target) return
  set({ starting: true })

  const id = query.newRunId()
  let progress: DumpProgress = { table: "", tables: 0, bytes: 0, warnings: "" }
  let end: (error: AppError | null) => void = () => undefined
  const ended = new Promise<AppError | null>((resolve) => (end = resolve))
  // Before the call: a short dump ends before the path is back.
  const stop = jobEvents<DumpProgress>(id, {
    onProgress: (p) => {
      progress = p
      patchJob(id, { progress })
    },
    onDone: () => end(null),
    onError: (error) => end(error),
  })

  let path = ""
  let restore = ""
  try {
    const started = await dump.startDump(id, {
      connUuid: target.connectionId,
      database: target.database,
      ...draft,
    })
    path = started.path
    restore = started.restore
  } catch (e) {
    toastFailure(text.failedToStart, toAppError(e).message)
  }
  if (!path) {
    stop()
    set({ starting: false })
    return
  }

  const parts = path.split(/[/\\]/)
  const file = parts.at(-1) ?? path
  set({
    starting: false,
    job: {
      id,
      name,
      path,
      file,
      folder: parts.at(-2) ?? "",
      restore,
      draft,
      progress,
      status: "running",
      cancelling: false,
      error: null,
    },
  })
  const error = await ended
  stop()
  const cancelled = error?.code === "CANCELLED"
  patchJob(id, {
    error,
    cancelling: false,
    status: cancelled ? "cancelled" : error ? "failed" : "done",
  })
  // The window says it when it is open.
  if (get().open) return
  if (cancelled) toastInfo(text.cancelledTitle)
  else if (error) toastFailure(text.failedTitle, error.detail ?? error.message)
  else toastSuccess(text.done(file), text.doneHidden)
}

// cancelDump asks the dump to stop. It ends with its CANCELLED error.
export async function cancelDump(): Promise<void> {
  const { job } = get()
  if (job?.status !== "running" || job.cancelling) return
  patchJob(job.id, { cancelling: true })
  try {
    await query.cancel(job.id)
  } catch (e) {
    // It ended before the cancel arrived.
    if (toAppError(e).code === "NOT_FOUND") return
    patchJob(job.id, { cancelling: false })
    toastFailure(text.stopFailed, toAppError(e).message)
  }
}
