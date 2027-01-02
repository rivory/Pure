const words = new Intl.RelativeTimeFormat("en", { numeric: "auto" })

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0)

// How long ago a time was, as it is said: "just now", "3 hours ago",
// "yesterday", "2 weeks ago", "last month".
export function ago(then: number, now = Date.now()): string {
  const passed = now - then
  if (passed < MINUTE) return "just now"
  // By the calendar: last night is yesterday this morning. Rounded, as a day on
  // which the clocks change is not 24 hours long.
  const days = Math.round((startOfDay(now) - startOfDay(then)) / (24 * HOUR))
  if (days === 0) {
    return passed < HOUR
      ? words.format(-Math.floor(passed / MINUTE), "minute")
      : words.format(-Math.floor(passed / HOUR), "hour")
  }
  if (days < 7) return words.format(-days, "day")
  if (days < 30) return words.format(-Math.floor(days / 7), "week")
  if (days < 365) return words.format(-Math.floor(days / 30), "month")
  return words.format(-Math.floor(days / 365), "year")
}
