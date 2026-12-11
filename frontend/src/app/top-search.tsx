import { Search } from "lucide-react"
import { formatShortcut, paletteShortcut } from "@/app/commands/shortcut"
import { useUiStore } from "@/app/ui-store"
import { noDrag, stopDoubleClick } from "@/app/window-drag"
import { Kbd } from "@/shared/ui/kbd"
import { strings } from "@/shared/strings"

// The search of the top bar: a 320 px button with the shortcut as a keycap. It
// opens the command palette, as Cmd/Ctrl+K does. The palette gives the focus
// back to it (see data-palette-trigger in commands/palette.tsx).
export function TopSearch() {
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen)

  return (
    <div className="w-80" style={noDrag} onDoubleClick={stopDoubleClick}>
      <button
        data-palette-trigger=""
        type="button"
        aria-haspopup="dialog"
        className="flex h-7 w-full items-center gap-2 rounded-lg border border-ps-line px-2 text-xs text-ps-text2 hover:bg-ps-raise"
        onClick={() => setPaletteOpen(true)}
      >
        <Search aria-hidden="true" className="size-4 shrink-0" />
        <span className="flex-1 truncate text-left">
          {strings.app.searchButton}
        </span>
        <Kbd>{formatShortcut(paletteShortcut)}</Kbd>
      </button>
    </div>
  )
}
