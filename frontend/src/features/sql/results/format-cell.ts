// The text of a cell. null is shown by the caller (as NULL), the rest is text:
// numbers, booleans and text as they are, arrays and objects as JSON.
export function formatCell(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value)
  }
  return JSON.stringify(value)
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
