import { useEffect } from "react"
import { useTabsStore } from "@/features/sql/tabs-store"
import { useUiStore } from "@/app/ui-store"

// The keyboard shortcuts of the whole window. Cmd on macOS and Ctrl elsewhere
// both work. (The sidebar adds its own Cmd/Ctrl+B.)
//   Cmd/Ctrl+T  new query tab
//   Cmd/Ctrl+K  show or hide the search field
export function useShortcuts() {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) return

      if (e.key === "t") {
        e.preventDefault() // Prevent the browser default behaviour
        useTabsStore.getState().addTab()
      } else if (e.key === "k") {
        e.preventDefault()
        useUiStore.getState().toggleSearch()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])
}
