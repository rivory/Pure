import type { CSSProperties, MouseEvent } from "react"

// The macOS title bar is hidden, so the top bar is what the user drags. Wails
// reads the --wails-draggable property of the element under the mouse, and a
// custom property is inherited: a button inside the bar would drag the window
// instead of being clicked unless it says no-drag itself.
export const dragRegion = { "--wails-draggable": "drag" } as CSSProperties
export const noDrag = { "--wails-draggable": "no-drag" } as CSSProperties

// A double click on the bar zooms the window. On a control it must not.
export function stopDoubleClick(e: MouseEvent) {
  e.stopPropagation()
}
