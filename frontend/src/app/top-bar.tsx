import { appWindow } from "@/api"
import { ModeSwitch } from "@/app/mode-switch"
import { TopSearch } from "@/app/top-search"
import { dragRegion, noDrag, stopDoubleClick } from "@/app/window-drag"
import { ThemeToggle } from "@/features/settings/theme-toggle"
import { cn } from "@/shared/lib/utils"
import { isMac } from "@/shared/lib/platform"

// The header of the window, 44 px, over the sidebar and the content. The macOS
// title bar is hidden, so this is what the user drags, and a double click zooms
// the window. Every control in it opts out of the drag (see window-drag.ts).
//
// On macOS Wails keeps the traffic lights (TitleBarHidden in main.go) at their
// standard place, about 8 to 68 px from the left edge, so the left cell keeps
// 88 px free there, as the canvas does. Other systems have a native frame.
export function TopBar() {
  async function handleDoubleClick() {
    try {
      await appWindow.titleBarDoubleClick()
    } catch (e) {
      console.error("Title bar double click failed", e)
    }
  }

  return (
    <header
      className="grid h-11 flex-none grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-ps-line bg-ps-side text-body text-ps-text2"
      style={dragRegion}
      onDoubleClick={handleDoubleClick}
    >
      <div
        className={cn("flex min-w-0 items-center", isMac ? "pl-22" : "pl-3")}
      >
        <ModeSwitch />
      </div>
      <TopSearch />
      <div className="flex items-center justify-end pr-2">
        <ThemeToggle
          className="size-7 rounded-lg border border-ps-line text-ps-text2"
          style={noDrag}
          onDoubleClick={stopDoubleClick}
        />
      </div>
    </header>
  )
}
