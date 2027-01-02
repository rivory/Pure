import { useEffect, useState } from "react"

// How long a run goes before the running state shows. A query that answers
// faster than this goes straight to its result, with no flash in between.
const SLOW_MS = 400

// True once `active` has lasted SLOW_MS.
export function useSlow(active: boolean): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!active) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(timer)
  }, [active])
  return active && slow
}
