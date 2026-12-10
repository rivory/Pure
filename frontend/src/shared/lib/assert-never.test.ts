import { describe, expect, it } from "vitest"
import { assertNever } from "./assert-never"

describe("assertNever", () => {
  it("throws with the value it was given", () => {
    expect(() => assertNever("table" as never)).toThrow(
      'Unexpected value: "table"',
    )
  })
})
