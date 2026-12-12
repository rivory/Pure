import { describe, expect, it } from "vitest"
import { lineAndColumn } from "./byte-offset"

describe("lineAndColumn", () => {
  it("counts from line 1, column 1", () => {
    expect(lineAndColumn("select 1", 0)).toEqual({ line: 1, column: 1 })
    expect(lineAndColumn("select 1", 7)).toEqual({ line: 1, column: 8 })
  })

  it("moves to the next line after a newline", () => {
    const text = "select 1;\nselect oops"
    expect(lineAndColumn(text, text.indexOf("oops"))).toEqual({
      line: 2,
      column: 8,
    })
  })

  it("counts bytes, not characters, in the offset", () => {
    // é is 2 bytes in UTF-8, so "oops" starts at byte 14 and character 13.
    const text = "select 'é'; oops"
    const byteOffset = new TextEncoder().encode(text.slice(0, 12)).length
    expect(byteOffset).toBe(13)
    expect(lineAndColumn(text, byteOffset)).toEqual({ line: 1, column: 13 })
  })

  it("keeps characters outside the basic plane whole", () => {
    const text = "select '😀'; oops"
    const byteOffset = new TextEncoder().encode("select '😀'; ").length
    expect(lineAndColumn(text, byteOffset)).toEqual({ line: 1, column: 14 })
  })

  it("stops at the end of the text", () => {
    expect(lineAndColumn("abc", 99)).toEqual({ line: 1, column: 4 })
  })
})
