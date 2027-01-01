import { toast } from "sonner"
// Import from the errors module, not "@/api": the api index also loads the
// Wails runtime, which a toast helper must not pull in.
import { toAppError } from "@/api/errors"

import { isToasterTarget } from "@/shared/lib/toaster"
import { strings } from "@/shared/strings"

const DEFAULT_ERROR_TITLE = strings.common.defaultErrorTitle

// toastError shows any rejection (AppError, Error, string) as a red toast.
export function toastError(e: unknown, title?: string) {
  const error = toAppError(e)
  toast.error(title ?? DEFAULT_ERROR_TITLE, { description: error.message })
}

// An optional id lets a later toast replace an earlier one (for example a
// "loading" toast replaced by its result), as the old single-toast viewport did.
type ToastId = string | number

// toastFailure shows a red toast for a failure whose message is already known.
export function toastFailure(
  title: string,
  description?: string,
  id?: ToastId,
) {
  return toast.error(title, { description, id })
}

export function toastSuccess(
  title: string,
  description?: string,
  id?: ToastId,
) {
  return toast.success(title, { description, id })
}

// The button goes away with its toast: without the focus in it, sonner gives the
// focus back to where it was before.
function action(label: string, run: () => void) {
  return {
    label,
    onClick: () => {
      const focused = document.activeElement
      if (focused instanceof HTMLElement && isToasterTarget(focused)) {
        focused.blur()
      }
      run()
    },
  }
}

// Longer than the others: there is a button to reach.
const UNDO_MS = 10_000

// toastUndo says what was done, with a button that takes it back.
export function toastUndo(title: string, onUndo: () => void) {
  return toast.success(title, {
    duration: UNDO_MS,
    action: action(strings.common.undo, onUndo),
  })
}

// toastRetry shows a red toast that stays until it is closed, for a failure that
// would lose something if it could not be tried again.
export function toastRetry(e: unknown, title: string, onRetry: () => void) {
  return toast.error(title, {
    description: toAppError(e).message,
    duration: Infinity,
    action: action(strings.common.tryAgain, onRetry),
  })
}

export function toastInfo(title: string, description?: string, id?: ToastId) {
  return toast.info(title, { description, id })
}
