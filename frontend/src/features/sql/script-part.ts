import { query } from "@/api"
import { indexOfByte } from "./byte-offset"

// Which part of the editor's text to run.

export interface Part {
  sql: string
  // The text before it.
  before: string
}

interface Range {
  from: number
  to: number
}

// The statement the cursor is in. Between two, it is the one that ends on the
// cursor's line (the cursor is often just after its semicolon), else the next;
// after the last, the last.
export function statementAt(
  text: string,
  statements: Range[],
  cursor: number,
): Range | undefined {
  let previous: Range | undefined
  for (const statement of statements) {
    if (cursor > statement.to) {
      previous = statement
      continue
    }
    if (cursor >= statement.from) return statement
    const sameLine = previous && !text.slice(previous.to, cursor).includes("\n")
    return sameLine ? previous : statement
  }
  return previous
}

// The statement of text at the cursor, or null when the text has none.
export async function currentStatement(
  text: string,
  cursor: number,
): Promise<Part | null> {
  // Without a semicolon there is one statement: no need to ask.
  if (!text.includes(";")) return { sql: text, before: "" }

  const ranges = (await query.statements(text)).map((s) => ({
    from: indexOfByte(text, s.start),
    to: indexOfByte(text, s.end),
  }))
  const found = statementAt(text, ranges, cursor)
  return found
    ? {
        sql: text.slice(found.from, found.to),
        before: text.slice(0, found.from),
      }
    : null
}
