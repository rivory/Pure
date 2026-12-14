import { strings } from "@/shared/strings"
import type { Width } from "./column-widths"

const STEP = 16

// The right edge of a column header: drag it, or use the arrow keys, to resize;
// double-click it, or press Enter, to fit the column to its values.
export function ResizeHandle({
  column,
  onResize,
}: {
  column: string
  onResize: (width: Width) => void
}) {
  // What the column measures now, whether or not it was given a width.
  const measure = (handle: Element) =>
    handle.parentElement?.querySelector<HTMLElement>("[data-column-box]")
      ?.offsetWidth ?? 0

  const drag = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    // Not a text selection.
    e.preventDefault()
    const from = e.clientX
    const width = measure(e.currentTarget)
    const move = (m: PointerEvent) => onResize(width + m.clientX - from)
    const up = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", up)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", up)
  }

  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={strings.sql.resizeColumn(column)}
      tabIndex={0}
      className="absolute inset-y-0 right-0 w-2 cursor-col-resize touch-none border-r-2 border-transparent outline-none hover:border-ps-link focus-visible:border-ps-link"
      onPointerDown={drag}
      onDoubleClick={() => onResize("fit")}
      onKeyDown={(e) => {
        if (e.key === "Enter") onResize("fit")
        else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          const by = e.key === "ArrowLeft" ? -STEP : STEP
          onResize(measure(e.currentTarget) + by)
        } else return
        e.preventDefault()
      }}
    />
  )
}
