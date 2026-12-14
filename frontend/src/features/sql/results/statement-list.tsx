import type { StatementResult } from "@/api"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"

const text = strings.sql

// What a statement did, in a few words: "1 row inserted", "3 rows updated".
export function statementSummary(s: StatementResult): string {
  if (s.error) return text.failedStatement(s.error.message)
  if (s.set) return text.selected(s.set.rowCount)

  switch (s.command) {
    case "INSERT":
      return text.inserted(s.rowsAffected)
    case "UPDATE":
      return text.updated(s.rowsAffected)
    case "DELETE":
      return text.deleted(s.rowsAffected)
    default:
      return text.done
  }
}

function ms(value: number): string {
  return value < 10 ? value.toFixed(1) : String(Math.round(value))
}

export interface StatementRow {
  // Its number, from 1.
  n: number
  sql: string
  summary: string
  failed: boolean
  durationMs: number
}

// What a statement of `script` was and did. The offsets of the result are in
// bytes of the script that was run.
export function statementRows(
  statements: StatementResult[],
  script: string,
): StatementRow[] {
  const bytes = new TextEncoder().encode(script)
  const decoder = new TextDecoder()
  return statements.map((s) => ({
    n: s.index + 1,
    sql: decoder.decode(bytes.slice(s.start, s.end)),
    summary: statementSummary(s),
    failed: !!s.error,
    durationMs: s.durationMs,
  }))
}

// Statements in the order they ran, each with its result.
export function StatementList({
  rows,
  lastRef,
}: {
  rows: StatementRow[]
  // On the last row, for a list that follows what is added.
  lastRef?: (row: HTMLTableRowElement | null) => void
}) {
  return (
    <table className="w-full border-separate border-spacing-0 font-mono text-xs tabular-nums">
      <thead>
        <tr>
          <th className="sticky top-0 h-10 w-6 border-b border-ps-line bg-ps-card" />
          <th className="sticky top-0 h-10 border-b border-ps-line bg-ps-card px-3 text-left font-sans text-sm font-normal">
            {text.statementColumn}
            <span className="block text-xs text-ps-muted">
              {text.statementSub}
            </span>
          </th>
          <th className="sticky top-0 h-10 border-b border-ps-line bg-ps-card px-3 text-left font-sans text-sm font-normal">
            {text.resultColumn}
            <span className="block text-xs text-ps-muted">
              {text.resultSub}
            </span>
          </th>
          <th className="sticky top-0 h-10 border-b border-ps-line bg-ps-card px-3 text-right font-sans text-sm font-normal">
            {text.timeColumn}
            <span className="block text-xs text-ps-muted">{text.timeSub}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s, i) => (
          <tr key={s.n} ref={i === rows.length - 1 ? lastRef : undefined}>
            <td className="h-7 border-b border-ps-line px-3 text-right text-ps-muted">
              {s.n}
            </td>
            <td className="h-7 max-w-xs truncate whitespace-nowrap border-b border-ps-line px-3">
              {s.sql}
            </td>
            <td
              className={cn(
                "h-7 whitespace-nowrap border-b border-ps-line px-3",
                s.failed && "text-ps-err",
              )}
            >
              {s.summary}
            </td>
            <td className="h-7 border-b border-ps-line px-3 text-right">
              {ms(s.durationMs)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
