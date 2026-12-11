import type { CSSProperties } from "react"
import { appWindow } from "@/api"
import { useUiStore } from "@/app/ui-store"
import { strings } from "@/shared/strings"

// The strip at the top of the window. The macOS title bar is hidden, so this is
// what the user drags, and a double click zooms the window.
export function TitleBar() {
  const searchVisible = useUiStore((s) => s.searchVisible)
  const setSearchVisible = useUiStore((s) => s.setSearchVisible)

  async function handleDoubleClick() {
    try {
      await appWindow.titleBarDoubleClick()
    } catch (e) {
      console.error("Title bar double click failed", e)
    }
  }

  return (
    <div
      className="w-full size-9 py-1 text-center text-sm bg-ps-side text-ps-text2 flex items-center justify-center"
      style={
        {
          "--wails-draggable": "drag",
        } as CSSProperties
      }
      onDoubleClick={handleDoubleClick}
    >
      {searchVisible ? (
        <div
          className="max-w-md w-full px-4"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="text"
            placeholder={strings.app.searchPlaceholder}
            className="w-full px-3 py-1 rounded border border-input bg-card text-ps-text placeholder:text-ps-muted"
            autoFocus
            onBlur={() => setSearchVisible(false)}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      ) : (
        <span>{strings.app.searchHint}</span>
      )}
    </div>
  )
}
