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

// The statements of a script, in the order they ran, each with its result.
export function StatementList({
  statements,
  script,
}: {
  statements: StatementResult[]
  // The script, to show each statement's own text.
  script: string
}) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const bytes = encoder.encode(script)

  return (
    <table className="w-full border-separate border-spacing-0 font-mono text-xs tabular-nums">
      <thead>
        <tr>
          <th className="h-10 w-6 border-b border-ps-line bg-ps-card" />
          <th className="h-10 border-b border-ps-line bg-ps-card px-3 text-left font-sans text-sm font-normal">
            {text.statementColumn}
            <span className="block text-xs text-ps-muted">
              {text.statementSub}
            </span>
          </th>
          <th className="h-10 border-b border-ps-line bg-ps-card px-3 text-left font-sans text-sm font-normal">
            {text.resultColumn}
            <span className="block text-xs text-ps-muted">
              {text.resultSub}
            </span>
          </th>
          <th className="h-10 border-b border-ps-line bg-ps-card px-3 text-right font-sans text-sm font-normal">
            {text.timeColumn}
            <span className="block text-xs text-ps-muted">{text.timeSub}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {statements.map((s) => (
          <tr key={s.index}>
            <td className="h-7 border-b border-ps-line px-3 text-right text-ps-muted">
              {s.index + 1}
            </td>
            <td className="h-7 max-w-xs truncate whitespace-nowrap border-b border-ps-line px-3">
              {decoder.decode(bytes.slice(s.start, s.end))}
            </td>
            <td
              className={cn(
                "h-7 whitespace-nowrap border-b border-ps-line px-3",
                s.error && "text-ps-err",
              )}
            >
              {statementSummary(s)}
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
