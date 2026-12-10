// The sonner toaster is rendered outside any dialog. While a Radix dialog is
// open, Radix treats everything outside it as "outside": it disables pointer
// events there and closes the dialog on an outside interaction. These helpers
// let the toaster (its close button, its action) stay usable on top of a dialog.

// True when the event target is inside the toaster.
export function isToasterTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("[data-sonner-toaster]") !== null
  )
}

// Wraps an `onInteractOutside` handler: an interaction with the toaster does
// not dismiss the dialog; everything else goes to the original handler.
export function ignoreToaster<E extends Event>(handler?: (event: E) => void) {
  return (event: E) => {
    if (isToasterTarget(event.target)) {
      event.preventDefault()
      return
    }
    handler?.(event)
  }
}
