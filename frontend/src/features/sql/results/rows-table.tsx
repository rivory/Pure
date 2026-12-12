import type { ResultSet } from "@/api"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { formatCell, isNumericType } from "./format-cell"

const text = strings.sql

// The rows of a result set that came with the run, in a plain table. The real
// grid (sorting, copying, the row inspector, virtual scrolling) comes with
// stage S4.
export function RowsTable({
  set,
  rows,
  firstRow = 0,
}: {
  set: ResultSet
  // The rows to show: the ones that came with the run, then the loaded pages.
  rows: unknown[][]
  // The index of the first row, for the numbers in the gutter.
  firstRow?: number
}) {
  return (
    <div className="min-h-0 flex-1 overflow-auto border-t border-ps-line">
      <table className="w-full border-separate border-spacing-0 font-mono text-xs tabular-nums">
        <thead>
          <tr>
            <th className="sticky top-0 h-10 w-6 border-b border-ps-line bg-ps-card px-3 text-right font-normal text-ps-muted" />
            {set.columns.map((column, i) => (
              <th
                key={i}
                scope="col"
                className={cn(
                  "sticky top-0 h-10 whitespace-nowrap border-b border-ps-line bg-ps-card px-3 text-left font-sans text-sm font-normal text-ps-text",
                  isNumericType(column.typeName) && "text-right",
                )}
              >
                {column.name}
                <span className="block font-sans text-xs text-ps-muted">
                  {column.typeName}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              <td className="h-7 border-b border-ps-line px-3 text-right text-ps-muted">
                {firstRow + r + 1}
              </td>
              {row.map((cell, c) => (
                <td
                  key={c}
                  className={cn(
                    "h-7 whitespace-nowrap border-b border-ps-line px-3",
                    isNumericType(set.columns[c]?.typeName ?? "") &&
                      "text-right",
                    cell === null && "text-ps-muted",
                  )}
                >
                  {cell === null ? text.nullCell : formatCell(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
