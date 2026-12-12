import { useEffect, useReducer, useRef } from "react"
import { spring, stepSpring, type Spring } from "./hairline"
import type { Pose } from "./drawing"

const KEYS = ["f", "y", "z", "k"] as const

// Four springs that follow a pose. Each frame it moves them and renders again,
// and it stops asking for frames once they have settled, and when the component
// goes away. When frozen (the motion setting is not "full") the pose is taken at
// once and no frame is ever scheduled.
export function useSprings(pose: Pose, frozen: boolean): Pose {
  const { f, y, z, k } = pose
  const springs = useRef<Record<(typeof KEYS)[number], Spring> | null>(null)
  springs.current ??= {
    f: spring(f),
    y: spring(y),
    z: spring(z),
    k: spring(k),
  }
  const [, render] = useReducer((n: number) => n + 1, 0)
  const frame = useRef(0)

  useEffect(() => {
    const sp = springs.current
    if (!sp) return
    const target = { f, y, z, k }
    let changed = false
    for (const key of KEYS) {
      if (Math.abs(sp[key].t - target[key]) > 0.001) {
        sp[key].t = target[key]
        changed = true
      }
    }
    if (!changed) return

    if (frozen) {
      for (const key of KEYS) stepSpring(sp[key], 0, true)
      render()
      return
    }
    if (frame.current) return

    let last = performance.now()
    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000))
      last = now
      let moving = false
      for (const key of KEYS) {
        if (stepSpring(sp[key], dt, false)) moving = true
      }
      frame.current = moving ? requestAnimationFrame(loop) : 0
      render()
    }
    frame.current = requestAnimationFrame(loop)
  }, [f, y, z, k, frozen])

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current)
      frame.current = 0
    },
    [],
  )

  const sp = springs.current
  return { f: sp.f.x, y: sp.y.x, z: sp.z.x, k: sp.k.x }
}
