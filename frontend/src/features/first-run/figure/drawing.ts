import {
  clamp,
  facing,
  fit,
  lerp,
  makeCam,
  open,
  poly,
  prism,
  proj,
  rings,
  rrect,
  ringAt,
  run,
  unproj,
  type Pt,
  type Pt3,
  type RingPoint,
} from "./hairline"

// The figure of the Welcome screen: three stacked database discs, and a plug on
// a cable that goes toward the socket in the middle disc. Ported from the design
// canvas (page "First run"); the numbers are the canvas's.

// The viewBox of the figure. Pointer positions are mapped into it.
export const VIEW_W = 400
export const VIEW_H = 320

const R = 36 // radius of a disc
const H = 18 // height of a disc
const G0 = 3 // gap between discs at rest
const BODY = 24
const PRONG = 11
const REACH = 66 // how far the plug can be from the socket and still follow
const SIDE = 30
const SEAT = 11 // how close the plug has to be to jump into the socket
const GAP = 11 // how far the discs open as the plug nears
const MID = H + G0 + H / 2
const REST = { f: R + 36, y: 16, z: 8 }
const END: Pt3 = [R + 96, 46, 0]

const C = makeCam(45, 0.5, 1.78)
fit(
  C,
  [
    [-R, -R, 0],
    [R, -R, 0],
    [-R, R, 0],
    [0, 0, 3 * H + 2 * (G0 + 18)],
    END,
    [R + REACH + BODY, -SIDE, 0],
    [R + REACH, SIDE, 0],
  ],
  200,
  168,
)
const P = proj(C)
const front = facing(C)
const RING = rrect(-R, -R, R, R, R, 14)
const INNER = rrect(-R + 2.2, -R + 2.2, R - 2.2, R - 2.2, R - 2.2, 14)

// A shape drawn on the side of a disc (the socket).
const onDrum = (pts: RingPoint[], z0: number) =>
  poly(pts.map((q) => P(Math.sqrt(R * R - q.u * q.u), q.u, z0 + q.v)))

const box = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  b: number,
  z0: number,
  z1: number,
) => {
  const [o, i] = rings(x0, y0, x1, y1, r, b)
  return prism(P, front, o, i, z0, z1)
}

function cable(f: number, y: number, z: number): string {
  const a: Pt3 = [f + BODY + 8, y, z]
  const b: Pt3 = [a[0] + 30, y, z]
  const c: Pt3 = [END[0] - 26, END[1] - 24, 0]
  const pts: Pt[] = []
  for (let i = 0; i <= 24; i++) {
    const t = i / 24
    const s = 1 - t
    const q = [0, 1, 2].map(
      (k) =>
        s * s * s * a[k] +
        3 * s * s * t * b[k] +
        3 * s * t * t * c[k] +
        t * t * t * END[k],
    )
    pts.push(P(q[0], q[1], q[2]))
  }
  return open(pts)
}

// The names of the paths, in the order they are drawn (see Figure).
export type PathName =
  | "d0"
  | "k0"
  | "s0"
  | "d1"
  | "k1"
  | "s1"
  | "mouth"
  | "slotA"
  | "slotB"
  | "d2"
  | "k2"
  | "s2"
  | "wire"
  | "pa"
  | "pak"
  | "pb"
  | "pbk"
  | "body"
  | "bodyk"
  | "collar"
  | "collark"
  | "grip"

export type Drawing = Record<PathName, string>

// The path data of the figure with the plug at (f, y, z) and the discs open by k.
export function drawing(f: number, y: number, z: number, k: number): Drawing {
  const o: Partial<Drawing> = {}
  const discs = ["d", "k", "s"] as const
  ;[0, 1, 2].forEach((n) => {
    const z0 = n * (H + G0 + k)
    const p = prism(P, front, RING, INNER, z0, z0 + H)
    o[`${discs[0]}${n}` as PathName] = p.sil
    o[`${discs[1]}${n}` as PathName] = p.crease
    o[`${discs[2]}${n}` as PathName] = open(ringAt(P, run(RING, front), z0 + 4))
  })
  const pz = H + G0 + k + H / 2
  o.mouth = onDrum(rrect(-11, -6.5, 11, 6.5, 4, 5), pz)
  const slots: Array<["slotA" | "slotB", number]> = [
    ["slotA", -4.6],
    ["slotB", 4.6],
  ]
  for (const [name, c] of slots) {
    o[name] = onDrum(rrect(c - 1.6, -3.4, c + 1.6, 3.4, 1.4, 4), pz)
  }
  o.wire = cable(f, y, z)
  const prongs: Array<["pa" | "pb", number]> = [
    ["pa", -4.6],
    ["pb", 4.6],
  ]
  for (const [name, d] of prongs) {
    const c = y + d
    const tip = clamp(f - PRONG, R + 0.5, f)
    const p =
      f - tip < 1
        ? { sil: "", crease: "" }
        : box(tip, c - 1.5, f, c + 1.5, 0.5, 0.2, z - 1.6, z + 1.6)
    o[name] = p.sil
    o[`${name}k` as "pak" | "pbk"] = p.crease
  }
  const body = box(f, y - 12, f + BODY, y + 12, 7, 1.8, z - 8, z + 8)
  const collar = box(
    f + BODY,
    y - 5.5,
    f + BODY + 8,
    y + 5.5,
    3,
    1.2,
    z - 4,
    z + 4,
  )
  o.body = body.sil
  o.bodyk = body.crease
  o.collar = collar.sil
  o.collark = collar.crease
  o.grip = [9, 13, 17]
    .map((u) => open([P(f + u, y - 8, z + 8), P(f + u, y + 8, z + 8)]))
    .join("")
  return o as Drawing
}

// Where the plug is: its distance from the socket (f), its side (y), its height
// (z) and how far the discs open (k).
export interface Pose {
  f: number
  y: number
  z: number
  k: number
}

export type Screen =
  "welcome" | "skipped" | "details" | "connecting" | "failed" | "ready"

export interface FigureState {
  screen: Screen
  // The "Add a connection" button is hovered or focused: the plug goes in.
  held: boolean
  // The pointer, in the units of the viewBox, or null when it is away.
  hand: Pt | null
  // How many of host, user, password and database are filled (0 to 4).
  filled: number
}

const SEATED: Pose = { f: R + 0.5, y: 0, z: MID, k: 0 }

// The pose the plug aims for.
export function figureTarget(s: FigureState): Pose {
  if (s.screen === "welcome" || s.screen === "skipped") {
    if (s.held) return SEATED
    if (!s.hand) return { f: REST.f, y: REST.y, z: REST.z, k: 0 }
    const [wx, wy] = unproj(C, s.hand[0], s.hand[1], MID)
    const ahead = wx - BODY / 2 - R
    if (Math.hypot(ahead > 0 ? ahead : 0, wy) < SEAT) return SEATED
    const x = clamp(wx - BODY / 2, R + 0.5, R + REACH)
    const near = clamp(1 - (Math.hypot(x - R, wy) - SEAT) / REACH, 0, 1)
    const k = near * GAP
    return { f: x, y: clamp(wy, -SIDE, SIDE), z: H + G0 + k + H / 2, k }
  }
  if (s.screen === "details") {
    const n = s.filled
    const t = n / 4
    const k = (0.3 + 0.7 * t) * GAP * (n ? 1 : 0)
    return {
      f: lerp(R + REACH - 6, R + 15, t),
      y: lerp(REST.y, 0, t),
      z: lerp(REST.z, H + G0 + k + H / 2, n ? 1 : 0),
      k,
    }
  }
  if (s.screen === "failed") return { f: R + 22, y: 6, z: MID + 6, k: 6 }
  return SEATED
}

// Whether the plug is in the socket.
export function isSeated(pose: Pose): boolean {
  return pose.f < R + 1
}
