import { describe, expect, it } from "vitest"

import { addRange, all, extend, only, selectedCount, toggle } from "./selection"

const spans = (s: ReturnType<typeof toggle>) =>
  s?.spans.map(({ from, to }) => [from, to])

describe("selecting rows", () => {
  it("takes a range from the anchor, and replaces it on the next Shift", () => {
    const ten = extend(only(4), 10)
    expect(spans(ten)).toEqual([[4, 10]])
    expect(spans(extend(ten, 1))).toEqual([[1, 4]])
  })

  it("adds and takes away single rows with Cmd", () => {
    const two = toggle(only(1), 5)
    expect(spans(two)).toEqual([
      [1, 1],
      [5, 5],
    ])
    // Shift from the row picked last leaves the other alone.
    expect(spans(extend(two ?? undefined, 7))).toEqual([
      [1, 1],
      [5, 7],
    ])
    expect(spans(toggle(extend(only(1), 3), 2))).toEqual([
      [1, 1],
      [3, 3],
    ])
    expect(toggle(only(1), 1)).toBeNull()
  })

  it("adds a range with Cmd+Shift, joined to the rows it touches", () => {
    const picked = toggle(only(0), 3) ?? undefined
    expect(spans(addRange(picked, 1))).toEqual([[0, 3]])
  })

  it("counts, and takes everything", () => {
    expect(selectedCount(all(5000))).toBe(5000)
    expect(selectedCount(toggle(only(1), 5) ?? undefined)).toBe(2)
    expect(selectedCount(undefined)).toBe(0)
  })
})
