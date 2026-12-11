import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

// Reads the --ps-* tokens from src/style.css and checks the WCAG 2 contrast of
// the pairs the app uses, in both themes. Text needs 4.5:1 and the marks (the
// area colours, the icon on the connected badge) need 3:1. The line, edge,
// veil, shadow and sheen tokens are translucent and are not colours of text.

const css = readFileSync(
  resolve(import.meta.dirname, "../../style.css"),
  "utf8",
)

// The declarations of the first rule with this selector, as { "ps-bg": "#fff" }.
function tokens(selector: string): Record<string, string> {
  const block = css.match(new RegExp(`^${selector}\\s*\\{([^}]*)\\}`, "m"))
  if (!block) throw new Error(`no ${selector} block in style.css`)
  const found: Record<string, string> = {}
  for (const m of block[1].matchAll(
    /--(ps-[a-z0-9]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g,
  )) {
    found[m[1]] = m[2].toLowerCase()
  }
  return found
}

// :root is the light theme; .dark overrides it, as the cascade does.
const themes = {
  light: tokens(":root"),
  dark: { ...tokens(":root"), ...tokens("\\.dark") },
}

function channel(value: number): number {
  const c = value / 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

// WCAG relative luminance of a #rrggbb colour.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

interface Pair {
  what: string
  fg: string
  bg: string
  min: number
}

const surfaces = ["ps-bg", "ps-side", "ps-card", "ps-raise"]
const textColours = [
  "ps-text",
  "ps-text2",
  "ps-muted",
  "ps-link",
  "ps-ok",
  "ps-warn",
  "ps-err",
]
const areaColours = ["ps-cust", "ps-sales", "ps-cat"]

const pairs: Pair[] = [
  ...textColours.flatMap((fg) =>
    surfaces.map((bg) => ({ what: "text", fg, bg, min: 4.5 })),
  ),
  ...areaColours.flatMap((fg) =>
    surfaces.map((bg) => ({ what: "area", fg, bg, min: 3 })),
  ),
  { what: "text on fill", fg: "ps-on", bg: "ps-accent", min: 4.5 },
  { what: "text on fill", fg: "ps-onerr", bg: "ps-danger", min: 4.5 },
  { what: "text on fill", fg: "ps-onwarn", bg: "ps-warn", min: 4.5 },
  // The plug icon on the "connected" badge of the connection list.
  { what: "icon on fill", fg: "ps-bg", bg: "ps-ok", min: 3 },
]

type Row = Pair & { ratio: number }

function measure(theme: keyof typeof themes): Row[] {
  const t = themes[theme]
  return pairs.map((p) => {
    for (const name of [p.fg, p.bg]) {
      if (!t[name]) throw new Error(`--${name} is not a hex token in ${theme}`)
    }
    return { ...p, ratio: contrast(t[p.fg], t[p.bg]) }
  })
}

// A table of every ratio, so a failure shows the whole picture.
function table(theme: string, rows: Row[]): string {
  const lines = rows.map(
    (r) =>
      `${r.ratio >= r.min ? "ok  " : "FAIL"} ${r.what.padEnd(13)} ` +
      `--${r.fg} on --${r.bg}`.padEnd(30) +
      ` ${r.ratio.toFixed(2)} (needs ${r.min})`,
  )
  return `\nContrast, ${theme} theme:\n${lines.join("\n")}\n`
}

describe("design token contrast", () => {
  it("finds the tokens of both themes", () => {
    for (const theme of ["light", "dark"] as const) {
      for (const name of [...surfaces, ...textColours, ...areaColours]) {
        expect(themes[theme][name], `--${name} in ${theme}`).toMatch(/^#/)
      }
    }
    // A parser that found nothing would pass every check below.
    expect(Object.keys(themes.dark).length).toBeGreaterThanOrEqual(19)
  })

  for (const theme of ["light", "dark"] as const) {
    it(`passes in the ${theme} theme`, () => {
      const rows = measure(theme)
      const failing = rows.filter((r) => r.ratio < r.min)
      expect(
        failing.length,
        `${failing.length} pair(s) below the minimum.${table(theme, rows)}`,
      ).toBe(0)
    })
  }
})
