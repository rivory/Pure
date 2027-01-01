import { useEffect } from "react"
import { findByShortcut, useCommandRegistry } from "@/app/commands/registry"
import { COMMAND_PREFIX } from "@/app/commands/shortcut"
import { useUiStore } from "@/app/ui-store"

// A modal dialog other than the palette is open: the window behind it is not
// to be driven by the keyboard.
export const OTHER_DIALOG_OPEN =
  "[role=dialog][data-state=open]:not([data-command-palette]), [role=alertdialog][data-state=open]"
export const ANY_DIALOG_OPEN =
  "[role=dialog][data-state=open], [role=alertdialog][data-state=open]"

const isPaletteKey = (e: KeyboardEvent) =>
  e.key.toLowerCase() === "p" && !e.altKey

// The keyboard shortcuts of the whole window, from one listener. Cmd on macOS
// and Ctrl elsewhere both work. (The sidebar adds its own Cmd/Ctrl+B.)
//   Cmd/Ctrl+P  show or hide the palette, to search
//   with Shift  the same, for commands
//   any other   the shortcut of a registered command, for example Cmd/Ctrl+N
//               for a new query tab
//
// The listener is on the window and runs after the target has had the key, so
// it works while the focus is in the SQL editor. CodeMirror only calls
// preventDefault for the keys it binds, and never stops the event. On macOS it
// binds Ctrl+P (line up) and Ctrl+N (line down), so those move the cursor; a key
// the editor has handled is left alone here.
export function useShortcuts() {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (!e.metaKey && !e.ctrlKey) return
      // A key held down runs its command once. On macOS a key the page leaves
      // goes to the menu bar, which would run it again, so it is taken here.
      if (e.repeat) {
        if (
          isPaletteKey(e) ||
          findByShortcut(useCommandRegistry.getState().commands, e)
        )
          e.preventDefault()
        return
      }

      // Also keeps Cmd/Ctrl+P from printing the window.
      if (isPaletteKey(e)) {
        e.preventDefault()
        // The palette searches the app, which Welcome does not show yet.
        if (useUiStore.getState().view !== "app") return
        // Not over another dialog; over the palette itself it closes it.
        if (document.querySelector(OTHER_DIALOG_OPEN)) return
        useUiStore.getState().togglePalette(e.shiftKey ? COMMAND_PREFIX : "")
        return
      }

      if (document.querySelector(ANY_DIALOG_OPEN)) return
      const command = findByShortcut(useCommandRegistry.getState().commands, e)
      if (command) {
        e.preventDefault() // Prevent the browser default behaviour
        command.run()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])
}
