import { strings } from "@/shared/strings"
import { toastFailure, toastSuccess } from "@/shared/toast"

// Puts text on the clipboard and says so, or says that it could not.
export async function copy(value: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
  } catch {
    toastFailure(strings.common.copyFailed, strings.common.copyFailedBody)
    return
  }
  toastSuccess(done)
}
