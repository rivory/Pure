import { jobEvents, query, toAppError, type AppError } from "@/api"
import { toastFailure } from "@/shared/toast"

// followJob listens to a job that writes a file, until it ends. It is called before
// the job starts, as a short one ends before the call that starts it is back.
// `ended` resolves with the error of the job, or null. `end` ends it from here,
// when it did not start.
export function followJob<P>(id: string, onProgress: (progress: P) => void) {
  let resolve: (error: AppError | null) => void
  const ended = new Promise<AppError | null>((r) => (resolve = r))
  const end = (error: AppError | null = null) => {
    stop()
    resolve(error)
  }
  const stop = jobEvents<P>(id, {
    onProgress,
    onDone: () => end(),
    onError: end,
  })
  return { ended, end }
}

// cancelJob asks a job to stop. It ends with its CANCELLED error, so it stays
// until then.
export async function cancelJob(
  job: { id: string; cancelling: boolean } | null,
  patch: (id: string, change: { cancelling: boolean }) => void,
  failed: string,
  cancel = query.cancel,
): Promise<void> {
  if (!job || job.cancelling) return
  patch(job.id, { cancelling: true })
  try {
    await cancel(job.id)
  } catch (e) {
    const { code, message } = toAppError(e)
    // It ended before the cancel arrived.
    if (code === "NOT_FOUND") return
    patch(job.id, { cancelling: false })
    toastFailure(failed, message)
  }
}
