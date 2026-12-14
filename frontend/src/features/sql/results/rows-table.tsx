import { useState, type KeyboardEvent } from "react"
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react"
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
import {
  resultKey,
  useColumnWidths,
  UUID_WIDTH,
  type Width,
} from "./column-widths"
import { copyText, isNumericType, typeLabel } from "./format-cell"
import { ResizeHandle } from "./resize-handle"
import { RowPanel, useRowPanel } from "./row-panel"

const text = strings.sql

export type Mark = "match" | "current"

const reveal = (cell: HTMLElement | null) =>
  cell?.scrollIntoView({ block: "nearest", inline: "nearest" })

// Says that a column can be sorted, faintly, and which way it is.
function SortMark({ desc }: { desc: boolean | undefined }) {
  const Icon = desc === undefined ? ChevronsUpDown : desc ? ArrowDown : ArrowUp
  return (
    <Icon
      aria-hidden
      className={cn(
        "size-3 flex-none",
        desc === undefined
          ? "text-ps-muted opacity-60 group-hover/sort:opacity-100"
          : "text-ps-link",
      )}
    />
  )
}

// The rows of a result set that came with the run, in a plain table. The real
// grid (sorting, copying, the row inspector, virtual scrolling) comes with
// stage S4.
export function RowsTable({
  set,
  rows,
  firstRow = 0,
  sort,
  onSort,
  mark,
}: {
  set: ResultSet
  // The rows to show: the ones that came with the run, then the loaded pages.
  rows: unknown[][]
  // The index of the first row, for the numbers in the gutter.
  firstRow?: number
  // The column the rows are ordered by, and the click that changes it.
  sort?: { column: number; desc: boolean }
  onSort: (column: number) => void
  // Whether a cell, by the number of its row among all of them, matches the
  // search, and is the match gone to.
  mark?: (row: number, column: number) => Mark | undefined
}) {
  // The value shown whole, when a cell was expanded.
  const [expanded, setExpanded] = useState<Expanded | null>(null)
  // What was right-clicked: a cell, or a column header (no row).
  const [target, setTarget] = useState<{
    column: number
    row?: unknown[]
  } | null>(null)
  const column = target && set.columns[target.column]

  // The row the keys and the panel are about, by its place on the page.
  const [selected, setSelected] = useState<number | null>(null)
  const panel = useRowPanel((s) => s.open)
  const setPanel = useRowPanel((s) => s.setOpen)
  const current = Math.min(selected ?? 0, rows.length - 1)

  // Space opens and closes the row, the arrows go from one to the next. Only
  // while the table itself has the focus: a button in a cell keeps its keys.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey) return
    if (e.key === " ") {
      setPanel(!panel)
    } else if (e.key === "Escape" && panel) {
      setPanel(false)
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const by = e.key === "ArrowDown" ? 1 : -1
      setSelected(
        selected === null
          ? 0
          : Math.min(Math.max(current + by, 0), rows.length - 1),
      )
    } else return
    e.preventDefault()
  }

  const key = resultKey(set.columns)
  const widths = useColumnWidths((s) => s.widths[key])
  const setWidth = useColumnWidths((s) => s.setWidth)
  // The box that holds a column's content, at the width chosen for it.
  const box = (i: number) => {
    const typeName = set.columns[i]?.typeName ?? ""
    // A uuid's box also holds its copy button.
    const width: Width | undefined =
      widths?.[i] ?? (typeName === "uuid" ? UUID_WIDTH : undefined)
    return {
      "data-column-box": true,
      className: cn(
        "flex items-center gap-1 overflow-hidden",
        width === undefined && "max-w-80",
        width === "fit" && "w-max max-w-[900px]",
        isNumericType(typeName) && "justify-end",
      ),
      style: typeof width === "number" ? { width } : undefined,
    }
  }

  return (
    <div className="flex min-h-0 flex-1 border-t border-ps-line">
      <ContextMenu>
        <ContextMenuTrigger>
          <div
            className="min-w-0 flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ps-link"
            tabIndex={0}
            role="region"
            aria-label={text.resultRows}
            onKeyDown={onKeyDown}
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
                      aria-sort={
                        sort?.column !== i
                          ? undefined
                          : sort.desc
                            ? "descending"
                            : "ascending"
                      }
                      data-column={i}
                      onContextMenu={() => setTarget({ column: i })}
                      className={cn(
                        "sticky top-0 h-10 whitespace-nowrap border-b border-ps-line bg-ps-card px-3 text-left font-sans text-sm font-normal text-ps-text",
                        isNumericType(column.typeName) && "text-right",
                      )}
                    >
                      <div {...box(i)}>
                        <button
                          type="button"
                          onClick={() => onSort(i)}
                          className={cn(
                            "group/sort min-w-0 cursor-pointer rounded-md px-1.5 outline-none hover:bg-ps-raise focus-visible:ring-2 focus-visible:ring-ps-link",
                            isNumericType(column.typeName)
                              ? "text-right"
                              : "text-left",
                          )}
                        >
                          <span
                            className={cn(
                              "flex items-center gap-1",
                              isNumericType(column.typeName) && "justify-end",
                            )}
                          >
                            <span className="truncate" title={column.name}>
                              {column.name}
                            </span>
                            <SortMark
                              desc={sort?.column === i ? sort.desc : undefined}
                            />
                          </span>
                          <span className="block truncate font-sans text-xs text-ps-muted">
                            {typeLabel(column.typeName)}
                          </span>
                        </button>
                      </div>
                      <ResizeHandle
                        column={column.name}
                        onResize={(width) => setWidth(key, i, width)}
                      />
                    </th>
                  ))}
                  {/* Takes the room left over, so a column is as wide as it says. */}
                  <th
                    aria-hidden
                    className="sticky top-0 w-full border-b border-ps-line bg-ps-card"
                  />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, r) => (
                  <tr
                    key={r}
                    aria-selected={selected !== null && r === current}
                    className="aria-selected:bg-ps-raise"
                    onClick={() => setSelected(r)}
                  >
                    <td className="h-7 border-b border-ps-line px-3 text-right text-ps-muted">
                      {firstRow + r + 1}
                    </td>
                    {row.map((cell, c) => {
                      const found = mark?.(firstRow + r, c)
                      return (
                        <td
                          key={c}
                          data-column={c}
                          data-found={found}
                          // Brought into sight when it is the one gone to.
                          ref={found === "current" ? reveal : undefined}
                          onContextMenu={() => setTarget({ column: c, row })}
                          className={cn(
                            "h-7 whitespace-nowrap border-b border-ps-line px-3",
                            isNumericType(set.columns[c]?.typeName ?? "") &&
                              "text-right",
                            found && "bg-ps-warn/20",
                            found === "current" &&
                              "outline outline-2 -outline-offset-2 outline-ps-warn",
                          )}
                        >
                          <div {...box(c)}>
                            <Cell
                              value={cell}
                              typeName={set.columns[c]?.typeName ?? ""}
                              column={set.columns[c]?.name ?? ""}
                              row={firstRow + r + 1}
                              onExpand={setExpanded}
                            />
                          </div>
                        </td>
                      )
                    })}
                    <td aria-hidden className="border-b border-ps-line" />
                  </tr>
                ))}
              </tbody>
            </table>
            <ValueDialog
              expanded={expanded}
              onClose={() => setExpanded(null)}
            />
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
                      .map((v, i) =>
                        copyText(v, set.columns[i]?.typeName ?? ""),
                      )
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
      {panel && rows[current] && (
        <RowPanel
          set={set}
          row={rows[current]}
          number={firstRow + current + 1}
        />
      )}
    </div>
  )
}
