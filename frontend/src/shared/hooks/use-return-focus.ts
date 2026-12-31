import { useRef } from "react"

// On close the focus goes back to the element that had it when the dialog
// opened. Radix would put it on the trigger, which is wrong for a dialog
// something else opened (the command palette). Radix still does that when
// nothing had the focus: a click does not focus a button in every webview.
export function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null)

  return {
    // Call it from onOpenAutoFocus, before the focus moves.
    remember: () => {
      opener.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
    },
    // Call it from onCloseAutoFocus.
    giveBack: (event: Event) => {
      const back = opener.current
      opener.current = null
      if (back && back !== document.body && back.isConnected) {
        event.preventDefault()
        back.focus()
      }
    },
  }
}
