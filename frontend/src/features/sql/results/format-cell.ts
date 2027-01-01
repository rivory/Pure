// How a value of a result is written, by the type of its column. The values are
// the ones the backend sends (see query.Convert).

// A value longer than this can be expanded.
export const LONG = 80
// The most of a value put in a cell, however wide its column is made.
export const SHOWN = 1000

export interface Shown {
  // What the cell says.
  text: string
  // Written in the muted colour: NULL and the empty string.
  muted?: boolean
  // The whole value, when the cell cannot show it all.
  full?: string
  // A uuid, shortened in the cell, to copy whole.
  id?: string
}

const isJson = (typeName: string) => typeName === "json" || typeName === "jsonb"

// An array as PostgreSQL writes it: {a,"b c",NULL}.
function arrayText(values: unknown[]): string {
  const element = (v: unknown): string => {
    if (v === null) return "NULL"
    if (Array.isArray(v)) return arrayText(v)
    const s = typeof v === "object" ? JSON.stringify(v) : String(v)
    return s === "" || /[\s,{}"\\]/.test(s) || /^null$/i.test(s)
      ? `"${s.replace(/["\\]/g, "\\$&")}"`
      : s
  }
  return `{${values.map(element).join(",")}}`
}

export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

// bytea comes as \x and hex; past the cap, an ellipsis and the whole size.
function bytes(value: string): Shown {
  const match = /^\\x([0-9a-f]*)(?:…(\d+))?$/.exec(value)
  if (!match) return { text: value }
  const [, hex, total] = match
  const count = total ? Number(total) : hex.length / 2
  const start = hex.length > 16 || total ? `\\x${hex.slice(0, 16)}…` : value
  return { text: `${start} (${size(count)})` }
}

// JSON laid out to be read; what does not parse stays as it is.
function pretty(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), null, 2)
  } catch {
    return json
  }
}

export function describeCell(value: unknown, typeName: string): Shown {
  if (value === null || value === undefined) {
    return { text: "NULL", muted: true }
  }
  if (value === "") return { text: "''", muted: true }

  // A JSON list arrives as an array, and must not be written as one of
  // PostgreSQL's.
  if (isJson(typeName)) {
    const json = typeof value === "string" ? value : JSON.stringify(value)
    return /^[[{]/.test(json) || json.length > LONG
      ? { text: json.slice(0, SHOWN), full: pretty(json) }
      : { text: json }
  }
  if (typeName === "bytea" && typeof value === "string") return bytes(value)
  // The column, not the text, decides how much of a uuid is seen.
  if (typeName === "uuid" && typeof value === "string") {
    return { text: value, id: value }
  }

  const written = Array.isArray(value)
    ? arrayText(value)
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value)
  return written.length > LONG || written.includes("\n")
    ? { text: written.slice(0, SHOWN), full: written }
    : { text: written }
}

// A value as it goes to the clipboard: whole, and as the database wrote it.
export function copyText(value: unknown, typeName: string): string {
  if (value === null || value === undefined) return "NULL"
  if (typeof value === "string") {
    // The mark and the size of a cut bytea are not part of the value.
    return typeName === "bytea" ? value.replace(/…\d+$/, "…") : value
  }
  if (Array.isArray(value) && !isJson(typeName)) return arrayText(value)
  return typeof value === "object" ? JSON.stringify(value) : String(value)
}

// The name of a type as SQL writes it: the server calls an array of text _text.
export function typeLabel(typeName: string): string {
  return typeName.startsWith("_") ? `${typeName.slice(1)}[]` : typeName
}

const NUMERIC_TYPES = new Set([
  "int2",
  "int4",
  "int8",
  "float4",
  "float8",
  "numeric",
  "oid",
  "money",
])

// Whether a column of this PostgreSQL type is right-aligned.
export function isNumericType(typeName: string): boolean {
  return NUMERIC_TYPES.has(typeName)
}
