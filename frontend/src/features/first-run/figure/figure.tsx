import { useEffect, useRef, useState } from "react"
import { useMotionStore } from "@/features/settings/motion-store"
import {
  drawing,
  figureTarget,
  isSeated,
  VIEW_H,
  VIEW_W,
  type Screen,
} from "./drawing"
import type { Pt } from "./hairline"
import { useSprings } from "./use-springs"

// The drawing of the Welcome screen: three stacked database discs and a plug on
// a cable. On Welcome the plug follows the pointer and goes into the socket when
// the "Add a connection" button is hovered or focused (held), so a keyboard user
// gets the same result. While the details are typed it creeps closer, field by
// field. It carries no meaning of its own, so it is hidden from screen readers.
export function Figure({
  screen,
  held,
  filled,
  lit,
  width,
  className,
}: {
  screen: Screen
  held: boolean
  // How many of host, user, password and database are filled (0 to 4).
  filled: number
  // The disc that is lit while connecting (0 to 2), or -1.
  lit: number
  width: number
  className?: string
}) {
  const svg = useRef<SVGSVGElement>(null)
  const level = useMotionStore((s) => s.level)
  const free = screen === "welcome" || screen === "skipped"

  // The pointer, in the units of the viewBox. Only Welcome follows it.
  const [hand, setHand] = useState<Pt | null>(null)
  useEffect(() => {
    if (!free) {
      setHand(null)
      return
    }
    const move = (e: PointerEvent) => {
      const box = svg.current?.getBoundingClientRect()
      if (!box || !box.width || !box.height) return
      setHand([
        ((e.clientX - box.left) * VIEW_W) / box.width,
        ((e.clientY - box.top) * VIEW_H) / box.height,
      ])
    }
    const leave = () => setHand(null)
    window.addEventListener("pointermove", move)
    document.documentElement.addEventListener("pointerleave", leave)
    return () => {
      window.removeEventListener("pointermove", move)
      document.documentElement.removeEventListener("pointerleave", leave)
    }
  }, [free])

  const target = figureTarget({ screen, held, hand, filled })
  const pose = useSprings(target, level !== "full")
  const d = drawing(pose.f, pose.y, pose.z, pose.k)

  const plugInHand =
    (free && hand !== null && !isSeated(target)) || screen === "details"
  const disc = (n: number) => (lit === n ? "sil hi" : "sil")
  const socket = lit < 0 && !plugInHand ? "nf hi" : "nf"

  return (
    <svg
      ref={svg}
      aria-hidden="true"
      focusable="false"
      className={`ps-fig ${className ?? ""}`}
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      width={width}
      height={(width * VIEW_H) / VIEW_W}
      style={{
        maxWidth: "100%",
        height: "auto",
        maxHeight: "calc(100vh - 200px)",
        touchAction: "pan-y",
      }}
    >
      <path className={disc(0)} d={d.d0} />
      <path className="nf" d={d.k0} />
      <path className="nf lo" d={d.s0} />
      <path className={disc(1)} d={d.d1} />
      <path className="nf" d={d.k1} />
      <path className="nf lo" d={d.s1} />
      <path className={socket} d={d.mouth} />
      <path className={socket} d={d.slotA} />
      <path className={socket} d={d.slotB} />
      <path className={disc(2)} d={d.d2} />
      <path className="nf" d={d.k2} />
      <path className="nf lo" d={d.s2} />
      <path className="nf" d={d.wire} />
      <path className="sil" d={d.pa} />
      <path className="nf" d={d.pak} />
      <path className="sil" d={d.pb} />
      <path className="nf" d={d.pbk} />
      <path className={plugInHand ? "sil hi" : "sil"} d={d.body} />
      <path className="nf" d={d.bodyk} />
      <path className="sil" d={d.collar} />
      <path className="nf" d={d.collark} />
      <path className="nf lo" d={d.grip} />
    </svg>
  )
}
