import { expect, it } from "vitest"
import { ago } from "./ago"

it("says how long ago a time was", () => {
  const now = new Date(2026, 11, 15, 10, 20).getTime()
  const on = (...date: [number, number, number, number?]) =>
    ago(new Date(...date).getTime(), now)

  expect(ago(now + 500, now)).toBe("just now")
  expect(ago(now - 5 * 60_000, now)).toBe("5 minutes ago")
  expect(on(2026, 11, 15, 7)).toBe("3 hours ago")
  // Less than a day, and yesterday all the same.
  expect(on(2026, 11, 14, 23)).toBe("yesterday")
  expect(on(2026, 11, 12)).toBe("3 days ago")
  expect(on(2026, 11, 1)).toBe("2 weeks ago")
  expect(on(2026, 10, 10)).toBe("last month")
  expect(on(2024, 5, 1)).toBe("2 years ago")
})
