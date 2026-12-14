import { useState } from "react"
import type { ResultSet } from "@/api"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu"
import { copy } from "@/shared/lib/copy"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Cell, ValueDialog, type Expanded } from "./cell"
import { copyText, isNumericType, typeLabel } from "./format-cell"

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
  // The value shown whole, when a cell was expanded.
  const [expanded, setExpanded] = useState<Expanded | null>(null)
  // What was right-clicked: a cell, or a column header (no row).
  const [target, setTarget] = useState<{
    column: number
    row?: unknown[]
  } | null>(null)
  const column = target && set.columns[target.column]

  return (
    <ContextMenu>
      <ContextMenuTrigger>
        <div
          className="min-h-0 flex-1 overflow-auto border-t border-ps-line"
          // A click elsewhere than on a cell or a header opens no menu.
          onContextMenu={(e) => {
            if (!(e.target as Element).closest("[data-column]"))
              e.preventDefault()
          }}
        >
          <table className="w-full border-separate border-spacing-0 font-mono text-xs tabular-nums">
            <thead>
              <tr>
                <th className="sticky top-0 h-10 w-6 border-b border-ps-line bg-ps-card px-3 text-right font-normal text-ps-muted" />
                {set.columns.map((column, i) => (
                  <th
                    key={i}
                    scope="col"
                    data-column={i}
                    onContextMenu={() => setTarget({ column: i })}
                    className={cn(
                      "sticky top-0 h-10 whitespace-nowrap border-b border-ps-line bg-ps-card px-3 text-left font-sans text-sm font-normal text-ps-text",
                      isNumericType(column.typeName) && "text-right",
                    )}
                  >
                    {column.name}
                    <span className="block font-sans text-xs text-ps-muted">
                      {typeLabel(column.typeName)}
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
                      data-column={c}
                      onContextMenu={() => setTarget({ column: c, row })}
                      className={cn(
                        "h-7 whitespace-nowrap border-b border-ps-line px-3",
                        isNumericType(set.columns[c]?.typeName ?? "") &&
                          "text-right",
                      )}
                    >
                      <Cell
                        value={cell}
                        typeName={set.columns[c]?.typeName ?? ""}
                        column={set.columns[c]?.name ?? ""}
                        row={firstRow + r + 1}
                        onExpand={setExpanded}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <ValueDialog expanded={expanded} onClose={() => setExpanded(null)} />
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {target?.row && column && (
          <>
            <ContextMenuItem
              onSelect={() =>
                void copy(
                  copyText(target.row?.[target.column], column.typeName),
                  text.copiedValue,
                )
              }
            >
              {text.copyCellValue}
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() =>
                void copy(
                  // Tabs between the values, as a spreadsheet pastes them.
                  (target.row ?? [])
                    .map((v, i) => copyText(v, set.columns[i]?.typeName ?? ""))
                    .join("\t"),
                  text.copiedRow,
                )
              }
            >
              {text.copyRow}
            </ContextMenuItem>
          </>
        )}
        {column && (
          <ContextMenuItem
            onSelect={() => void copy(column.name, text.copiedName)}
          >
            {text.copyColumnName}
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}
