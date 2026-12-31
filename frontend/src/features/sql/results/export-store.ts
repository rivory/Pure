import { create } from "zustand"
import {
  jobEvents,
  query,
  toAppError,
  type AppError,
  type ExportProgress,
  type ExportSpec,
} from "@/api"
import { strings } from "@/shared/strings"
import { toastFailure, toastInfo, toastSuccess } from "@/shared/toast"

const text = strings.export

// Exports to a file, one at a time. The state is here and not in a pane, which
// unmounts when another tab is opened while the file is written.

export interface ExportJob {
  id: string
  tabId: string
  file: string
  folder: string
  // The query runs again, so its tab is busy.
  allRows: boolean
  progress: ExportProgress
  hidden: boolean
  cancelling: boolean
}

// The choices of the dialog, kept for the next export until the app closes.
export interface ExportOptions {
  format: ExportSpec["format"]
  header: boolean
  nullWord: boolean
}

interface ExportState {
  options: ExportOptions
  // The save dialog of the system is open.
  saving: boolean
  job: ExportJob | null
}

export const useExportStore = create<ExportState>(() => ({
  options: { format: "csv", header: true, nullWord: false },
  saving: false,
  job: null,
}))

const patchJob = (id: string, patch: Partial<ExportJob>) =>
  useExportStore.setState(({ job }) =>
    job?.id === id ? { job: { ...job, ...patch } } : {},
  )

export const setExportOptions = (patch: Partial<ExportOptions>) =>
  useExportStore.setState(({ options }) => ({
    options: { ...options, ...patch },
  }))

// The last part of a path and the folder it is in, on any system.
function splitPath(path: string): { file: string; folder: string } {
  const parts = path.split(/[/\\]/)
  return { file: parts.at(-1) ?? path, folder: parts.at(-2) ?? "" }
}

// startExport asks where to save and begins to write. It resolves with whether
// it began: not when the user closed the save dialog, or when another export is
// going on.
export async function startExport(
  tabId: string,
  spec: ExportSpec,
  suggestedName: string,
): Promise<boolean> {
  const { saving, job } = useExportStore.getState()
  if (saving || job) return false
  useExportStore.setState({ saving: true })

  const id = query.newRunId()
  let progress: ExportProgress = { rows: 0, total: 0, bytes: 0, cut: 0 }
  let end: (error: AppError | null) => void = () => undefined
  const ended = new Promise<AppError | null>((resolve) => (end = resolve))
  // Before the call: a short export ends before the path is back.
  const stop = jobEvents<ExportProgress>(id, {
    onProgress: (p) => {
      progress = p
      patchJob(id, { progress })
    },
    onDone: () => end(null),
    onError: (error) => end(error),
  })

  let path: string
  try {
    path = await query.exportResult(id, spec, suggestedName)
  } catch (e) {
    stop()
    useExportStore.setState({ saving: false })
    toastFailure(text.failed, toAppError(e).message)
    return false
  }
  if (!path) {
    stop()
    useExportStore.setState({ saving: false })
    return false
  }

  const { file, folder } = splitPath(path)
  useExportStore.setState({
    saving: false,
    job: {
      id,
      tabId,
      file,
      folder,
      allRows: spec.allRows,
      progress,
      hidden: false,
      cancelling: false,
    },
  })
  void ended.then((error) => {
    stop()
    useExportStore.setState({ job: null })
    if (error?.code === "CANCELLED") toastInfo(text.cancelled)
    else if (error) toastFailure(text.failed, error.message)
    else {
      toastSuccess(text.done(progress.rows, file))
      if (progress.cut > 0) toastInfo(text.cut(progress.cut))
    }
  })
  return true
}

export function hideExport(): void {
  const { job } = useExportStore.getState()
  if (job) patchJob(job.id, { hidden: true })
}

export function showExport(): void {
  const { job } = useExportStore.getState()
  if (job) patchJob(job.id, { hidden: false })
}

// cancelExport asks the export to stop. It ends with its CANCELLED error, so the
// job stays until then.
export async function cancelExport(): Promise<void> {
  const { job } = useExportStore.getState()
  if (!job || job.cancelling) return
  patchJob(job.id, { cancelling: true })
  try {
    await query.cancel(job.id)
  } catch (e) {
    // It ended before the cancel arrived.
    if (toAppError(e).code === "NOT_FOUND") return
    patchJob(job.id, { cancelling: false })
    toastFailure(text.failed, toAppError(e).message)
  }
}
