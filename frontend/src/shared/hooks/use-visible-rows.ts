import { useCallback, useLayoutEffect, useState, type RefObject } from "react"

// The range moves this many rows at a time, so that most scroll events change
// nothing, and twice as many are drawn above and below what is on screen.
const STEP = 10
// How many rows fit where nothing can be measured: in a test.
const UNMEASURED = 40

// Which rows of a list to draw, for a list of many rows of the same height:
// from `from` up to, and without, `to`. The list starts at the top of the
// element that scrolls. `measure` brings the range up to date after the element
// was scrolled by the program, without waiting for its event.
export function useVisibleRows(
  scroller: RefObject<HTMLElement | null>,
  count: number,
  rowHeight: number,
) {
  const [range, setRange] = useState({ from: 0, to: UNMEASURED })

  const measure = useCallback(() => {
    const element = scroller.current
    if (!element) return
    const top = element.scrollTop / rowHeight
    const fit = element.clientHeight / rowHeight || UNMEASURED
    const from = (Math.floor(top / STEP) - 2) * STEP
    const to = (Math.ceil((top + fit) / STEP) + 2) * STEP
    setRange((r) => (r.from === from && r.to === to ? r : { from, to }))
  }, [scroller, rowHeight])

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    measure()
    element.addEventListener("scroll", measure, { passive: true })
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => {
      element.removeEventListener("scroll", measure)
      observer.disconnect()
    }
  }, [scroller, measure])

  // A list that got shorter is scrolled back by the browser a moment later.
  const from = Math.max(
    0,
    Math.min(range.from, count - (range.to - range.from)),
  )
  return { from, to: Math.min(range.to, count), measure }
}
