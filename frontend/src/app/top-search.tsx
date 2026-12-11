import { useEffect, useRef } from "react"
import { Search } from "lucide-react"
import { useUiStore } from "@/app/ui-store"
import { noDrag, stopDoubleClick } from "@/app/window-drag"
import { isMac } from "@/shared/lib/platform"
import { strings } from "@/shared/strings"

// The search of the top bar: a 320 px button with the shortcut as a keycap.
// It opens the search field in its place, which closes when it loses focus (the
// state is in the UI store, so Cmd+K opens it too). The palette of the next
// step replaces the field.
export function TopSearch() {
  const visible = useUiStore((s) => s.searchVisible)
  const setVisible = useUiStore((s) => s.setSearchVisible)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)

  // After Escape the focus goes back to the button that opened the field.
  useEffect(() => {
    if (!visible && restoreFocus.current) {
      restoreFocus.current = false
      buttonRef.current?.focus()
    }
  }, [visible])

  return (
    <div className="w-80" style={noDrag} onDoubleClick={stopDoubleClick}>
      {visible ? (
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-ps-text2"
          />
          <input
            type="text"
            aria-label={strings.app.searchButton}
            placeholder={strings.app.searchPlaceholder}
            className="h-7 w-full rounded-lg border border-ps-line bg-ps-bg pl-8 pr-2 text-xs text-ps-text placeholder:text-ps-muted"
            autoFocus
            onBlur={() => setVisible(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                restoreFocus.current = true
                setVisible(false)
              }
            }}
          />
        </div>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          className="flex h-7 w-full items-center gap-2 rounded-lg border border-ps-line px-2 text-xs text-ps-text2 hover:bg-ps-raise"
          onClick={() => setVisible(true)}
        >
          <Search aria-hidden="true" className="size-4 shrink-0" />
          <span className="flex-1 truncate text-left">
            {strings.app.searchButton}
          </span>
          <kbd className="rounded-sm border border-ps-line px-1 font-mono text-xs leading-4 text-ps-text2">
            {isMac
              ? strings.app.searchShortcutMac
              : strings.app.searchShortcutOther}
          </kbd>
        </button>
      )}
    </div>
  )
}
