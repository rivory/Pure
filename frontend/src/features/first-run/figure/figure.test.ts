import { describe, expect, it } from "vitest"
import { figureTarget, drawing } from "./drawing"
import {
  fit,
  hull,
  makeCam,
  proj,
  rrect,
  run,
  spring,
  stepSpring,
  unproj,
} from "./hairline"

describe("hairline", () => {
  it("unproj undoes proj on the floor", () => {
    const cam = makeCam(45, 0.5, 1.78)
    fit(
      cam,
      [
        [0, 0, 0],
        [50, 20, 0],
      ],
      200,
      168,
    )
    const [sx, sy] = proj(cam)(12, -7, 5)
    const [x, y] = unproj(cam, sx, sy, 5)
    expect(x).toBeCloseTo(12, 6)
    expect(y).toBeCloseTo(-7, 6)
  })

  it("hull keeps only the outer points", () => {
    const h = hull([
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
      [2, 2],
    ])
    expect(h).toHaveLength(4)
  })

  it("rrect has n+1 points per corner", () => {
    expect(rrect(0, 0, 10, 10, 2, 4)).toHaveLength(20)
  })

  it("run returns a contiguous stretch, wrapping around", () => {
    const ring = rrect(0, 0, 10, 10, 2, 4)
    const picked = run(ring, (q) => q.u > 5)
    expect(picked.length).toBeGreaterThan(0)
    expect(picked.every((q) => q.u > 5)).toBe(true)
  })

  it("a spring settles on its target, and a frozen one jumps there", () => {
    const sp = spring(0)
    sp.t = 10
    let frames = 0
    while (stepSpring(sp, 1 / 60, false) && frames++ < 1000);
    expect(sp.x).toBe(10)
    expect(frames).toBeLessThan(1000)

    const frozen = spring(0)
    frozen.t = 5
    expect(stepSpring(frozen, 1 / 60, true)).toBe(false)
    expect(frozen.x).toBe(5)
  })
})

describe("figureTarget", () => {
  const base = {
    screen: "welcome",
    held: false,
    hand: null,
    filled: 0,
  } as const

  it("rests when nobody holds or points", () => {
    expect(figureTarget(base).k).toBe(0)
    expect(figureTarget(base).f).toBeGreaterThan(40)
  })

  it("seats the plug when the button is held", () => {
    const pose = figureTarget({ ...base, held: true })
    expect(pose.f).toBeLessThan(37)
    expect(pose.k).toBe(0)
  })

  it("creeps closer as the form fills", () => {
    const none = figureTarget({ ...base, screen: "details" })
    const all = figureTarget({ ...base, screen: "details", filled: 4 })
    expect(all.f).toBeLessThan(none.f)
    expect(all.k).toBeGreaterThan(none.k)
  })
})

describe("drawing", () => {
  it("gives a path for every part", () => {
    const d = drawing(80, 10, 8, 0)
    expect(d.d0.startsWith("M")).toBe(true)
    expect(d.body.startsWith("M")).toBe(true)
    expect(d.wire.startsWith("M")).toBe(true)
  })
})
