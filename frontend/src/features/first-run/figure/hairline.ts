// Drawing helpers copied from the Hairline engine (via the pureSQL design
// canvas, page "First run"): an isometric projection, rounded outlines, convex
// hulls and a damped spring. See THIRD_PARTY_NOTICES.md for the licence.
//
// MIT License. Copyright (c) 2026 Lucas Marques.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions: The above copyright
// notice and this permission notice shall be included in all copies or
// substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
// WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
// TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
// NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
// LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
// CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
// SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

export type Pt = [number, number]
export type Pt3 = [number, number, number]

export const clamp = (v: number, a: number, b: number) =>
  Math.max(a, Math.min(b, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const rad = (d: number) => (d * Math.PI) / 180
const r2 = (n: number) => Math.round(n * 100) / 100

// SVG path data: a closed polygon, and an open polyline.
export const poly = (pts: Pt[]) =>
  "M" + pts.map((p) => r2(p[0]) + " " + r2(p[1])).join("L") + "Z"
export const open = (pts: Pt[]) =>
  pts.length < 2
    ? ""
    : "M" + pts.map((p) => r2(p[0]) + " " + r2(p[1])).join("L")

// A camera: the turn around the vertical axis (az), the tilt (k, 0 to 1), the
// scale (S) and the offset (ox, oy) that fit() sets.
export interface Cam {
  az: number
  k: number
  S: number
  ox: number
  oy: number
}

export const makeCam = (azDeg: number, k: number, S: number): Cam => ({
  az: rad(azDeg),
  k,
  S,
  ox: 0,
  oy: 0,
})

export type Projector = (x: number, y: number, z: number) => Pt

export function proj(C: Cam): Projector {
  const c = Math.cos(C.az)
  const s = Math.sin(C.az)
  const zf = Math.sqrt(1 - C.k * C.k)
  return (x, y, z) => {
    const X = x * c - y * s
    const Y = x * s + y * c
    return [C.ox + C.S * X, C.oy + C.S * (Y * C.k - z * zf)]
  }
}

// Centres the points of a scene on (cx, cy) by moving the camera.
export function fit(C: Cam, pts: Pt3[], cx: number, cy: number) {
  C.ox = 0
  C.oy = 0
  const P = proj(C)
  let a = 1e9
  let b = -1e9
  let c = 1e9
  let d = -1e9
  for (const p of pts) {
    const q = P(p[0], p[1], p[2])
    a = Math.min(a, q[0])
    b = Math.max(b, q[0])
    c = Math.min(c, q[1])
    d = Math.max(d, q[1])
  }
  C.ox = cx - (a + b) / 2
  C.oy = cy - (c + d) / 2
}

// The inverse of proj for a point at height z: screen to the floor plane.
export function unproj(C: Cam, sx: number, sy: number, z: number): Pt {
  const c = Math.cos(C.az)
  const s = Math.sin(C.az)
  const zf = Math.sqrt(1 - C.k * C.k)
  const X = (sx - C.ox) / C.S
  const Y = ((sy - C.oy) / C.S + z * zf) / C.k
  return [X * c + Y * s, -X * s + Y * c]
}

// A point of an outline: its position (u, v) and the outward normal (nu, nv).
export interface RingPoint {
  u: number
  v: number
  nu: number
  nv: number
}

// A rounded rectangle as points, n per corner.
export function rrect(
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  r: number,
  n = 4,
): RingPoint[] {
  r = Math.max(0, Math.min(r, (u1 - u0) / 2, (v1 - v0) / 2))
  const out: RingPoint[] = []
  const corners: Array<[number, number, number]> = [
    [u1 - r, v1 - r, 0],
    [u0 + r, v1 - r, 90],
    [u0 + r, v0 + r, 180],
    [u1 - r, v0 + r, 270],
  ]
  for (const [cu, cv, a0] of corners) {
    for (let k = 0; k <= n; k++) {
      const a = rad(a0 + (90 * k) / n)
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      out.push({ u: cu + r * ca, v: cv + r * sa, nu: ca, nv: sa })
    }
  }
  return out
}

// The convex hull of points (monotone chain).
export function hull(input: Pt[]): Pt[] {
  const pts = input.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o: Pt, a: Pt, b: Pt) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lo: Pt[] = []
  const up: Pt[] = []
  for (const p of pts) {
    while (lo.length > 1 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0)
      lo.pop()
    lo.push(p)
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (up.length > 1 && cross(up[up.length - 2], up[up.length - 1], p) <= 0)
      up.pop()
    up.push(p)
  }
  lo.pop()
  up.pop()
  return lo.concat(up)
}

export const ringAt = (P: Projector, ring: RingPoint[], z: number): Pt[] =>
  ring.map((q) => P(q.u, q.v, z))

// Whether an outline point faces the viewer.
export const facing = (C: Cam) => {
  const s = Math.sin(C.az)
  const c = Math.cos(C.az)
  return (q: RingPoint) => q.nu * s + q.nv * c >= -1e-6
}

// The first run of consecutive points that keep() accepts, wrapping around.
export function run(
  ring: RingPoint[],
  keep: (q: RingPoint) => boolean,
): RingPoint[] {
  const n = ring.length
  let s = -1
  for (let i = 0; i < n; i++) {
    if (keep(ring[i]) && !keep(ring[(i + n - 1) % n])) {
      s = i
      break
    }
  }
  if (s < 0) return keep(ring[0]) ? ring.slice() : []
  const out: RingPoint[] = []
  for (let k = 0; k < n && keep(ring[(s + k) % n]); k++) {
    out.push(ring[(s + k) % n])
  }
  return out
}

// A prism: its silhouette (the hull of the top and bottom outlines) and the
// crease of its inner outline on top, where it faces the viewer.
export function prism(
  P: Projector,
  front: (q: RingPoint) => boolean,
  ring: RingPoint[],
  inner: RingPoint[] | null,
  z0: number,
  z1: number,
) {
  return {
    sil: poly(hull(ringAt(P, ring, z1).concat(ringAt(P, ring, z0)))),
    crease: inner ? open(ringAt(P, run(inner, front), z1)) : "",
  }
}

export const rings = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  b: number,
): [RingPoint[], RingPoint[]] => [
  rrect(x0, y0, x1, y1, r),
  rrect(x0 + b, y0 + b, x1 - b, y1 - b, Math.max(0.3, r - b)),
]

// A damped spring on one number: x moves to t.
export interface Spring {
  x: number
  v: number
  t: number
  k: number
  c: number
  m: number
  eps: number
}

export function spring(
  x: number,
  o: Partial<Pick<Spring, "k" | "c" | "m" | "eps">> = {},
): Spring {
  return {
    x,
    v: 0,
    t: x,
    k: o.k ?? 100,
    c: o.c ?? 18,
    m: o.m ?? 1,
    eps: o.eps ?? 0.01,
  }
}

// Moves the spring by dt seconds. It returns whether it is still moving. When
// frozen it goes straight to its target and never moves.
export function stepSpring(sp: Spring, dt: number, frozen: boolean): boolean {
  if (frozen) {
    sp.x = sp.t
    sp.v = 0
    return false
  }
  const n = Math.max(1, Math.ceil(dt * 240))
  const h = dt / n
  for (let i = 0; i < n; i++) {
    const a = (-sp.k * (sp.x - sp.t) - sp.c * sp.v) / sp.m
    sp.v += a * h
    sp.x += sp.v * h
  }
  if (Math.abs(sp.x - sp.t) < sp.eps && Math.abs(sp.v) < sp.eps * 10) {
    sp.x = sp.t
    sp.v = 0
    return false
  }
  return true
}
