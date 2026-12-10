import { describe, expect, it } from "vitest"

import { connectionKey } from "./connection-key"

// The generated type says number[]; Go sends a string. The tests cast to cover
// the shape that really arrives.
const withUuid = (uuid: unknown) => ({ uuid: uuid as number[] })

describe("connectionKey", () => {
  it("returns a string uuid as it is", () => {
    expect(
      connectionKey(withUuid("0b1c2d3e-0000-4000-8000-000000000001")),
    ).toBe("0b1c2d3e-0000-4000-8000-000000000001")
  })

  it("joins an array uuid", () => {
    expect(connectionKey(withUuid([11, 28, 45, 62]))).toBe("11,28,45,62")
  })

  it("gives different keys to different uuids", () => {
    expect(connectionKey(withUuid("a"))).not.toBe(connectionKey(withUuid("b")))
    expect(connectionKey(withUuid([1, 2]))).not.toBe(
      connectionKey(withUuid([2, 1])),
    )
  })

  it("returns an empty key when there is no uuid", () => {
    expect(connectionKey(withUuid(undefined))).toBe("")
    expect(connectionKey(withUuid(null))).toBe("")
  })
})
