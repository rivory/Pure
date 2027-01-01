import type { StatementResult } from "@/api"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"

const text = strings.sql

export interface NoticeRow {
  level: string
  message: string
  statement: number
  detail?: string
  hint?: string
}

// The notices of every statement of a run, in the order they came.
export function collectNotices(statements: StatementResult[]): NoticeRow[] {
  return statements.flatMap((s) =>
    (s.notices ?? []).map((n) => ({
      level: n.severity,
      message: n.message,
      statement: s.index + 1,
      detail: n.detail,
      hint: n.hint,
    })),
  )
}

// What the server said besides the result: NOTICE and WARNING messages.
export function NoticesTable({ notices }: { notices: NoticeRow[] }) {
  return (
    <div className="min-h-0 flex-1 overflow-auto border-t border-ps-line">
      <table className="w-full border-separate border-spacing-0 text-xs">
        <thead>
          <tr>
            {[
              text.levelColumn,
              text.messageColumn,
              text.noticeStatementColumn,
            ].map((name) => (
              <th
                key={name}
                scope="col"
                className="sticky top-0 h-10 border-b border-ps-line bg-ps-card px-3 text-left text-sm font-normal"
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {notices.map((n, i) => (
            <tr key={i}>
              <td
                className={cn(
                  "h-7 border-b border-ps-line px-3 font-mono",
                  n.level === "WARNING" && "text-ps-err",
                )}
              >
                {n.level}
              </td>
              <td className="h-7 border-b border-ps-line px-3 py-1">
                {n.message}
                {[n.detail, n.hint].filter(Boolean).map((more) => (
                  <span key={more} className="block text-ps-muted">
                    {more}
                  </span>
                ))}
              </td>
              <td className="h-7 border-b border-ps-line px-3 font-mono">
                {n.statement}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
