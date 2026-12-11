import { describe, expect, it } from "vitest"
import { formatShortcut } from "./shortcut"

describe("formatShortcut", () => {
  it("uses the Command symbol on macOS", () => {
    expect(formatShortcut({ key: "t" }, true)).toBe("⌘T")
    expect(formatShortcut({ key: "t", shift: true }, true)).toBe("⇧⌘T")
    expect(formatShortcut({ key: "enter", alt: true }, true)).toBe("⌥⌘↵")
  })

  it("spells Ctrl elsewhere", () => {
    expect(formatShortcut({ key: "k" }, false)).toBe("Ctrl K")
    expect(formatShortcut({ key: "t", shift: true }, false)).toBe(
      "Ctrl Shift T",
    )
  })
})
