import { toast } from "sonner"
// Import from the errors module, not "@/api": the api index also loads the
// Wails runtime, which a toast helper must not pull in.
import { toAppError } from "@/api/errors"

import { strings } from "@/shared/strings"

const DEFAULT_ERROR_TITLE = strings.common.defaultErrorTitle

// toastError shows any rejection (AppError, Error, string) as a red toast.
export function toastError(e: unknown, title?: string) {
  const error = toAppError(e)
  toast.error(title ?? DEFAULT_ERROR_TITLE, { description: error.message })
}

// toastFailure shows a red toast for a failure whose message is already known.
export function toastFailure(title: string, description?: string) {
  toast.error(title, { description })
}

export function toastSuccess(title: string, description?: string) {
  toast.success(title, { description })
}

export function toastInfo(title: string, description?: string) {
  toast.info(title, { description })
}
