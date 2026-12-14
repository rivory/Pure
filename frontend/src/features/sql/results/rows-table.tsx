import { useState, type KeyboardEvent, type MouseEvent } from "react"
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
import type { CopyFormat } from "./copy-result-menu"
import {
  addRange,
  all,
  extend,
  isSelected,
  only,
  selectedCount,
  toggle,
  type Selection,
  type Span,
} from "./selection"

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
  selection,
  onSelect,
  onGoTo,
  onCopy,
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
  // The rows selected, by their number among all of them.
  selection?: Selection
  onSelect: (selection: Selection | null) => void
  // Turns to the page of a row.
  onGoTo: (row: number) => void
  onCopy: (format: CopyFormat, spans: Span[]) => void
}) {
  // The value shown whole, when a cell was expanded.
  const [expanded, setExpanded] = useState<Expanded | null>(null)
  // What was right-clicked: a cell, or a column header (no row).
  const [target, setTarget] = useState<{
    column: number
    row?: unknown[]
    // Its number among all the rows.
    at?: number
  } | null>(null)
  const column = target && set.columns[target.column]

  const panel = useRowPanel((s) => s.open)
  const setPanel = useRowPanel((s) => s.setOpen)
  // The row the panel shows: the last one gone to, if it is on this page.
  const lead = selection ? selection.lead - firstRow : 0
  const current = lead >= 0 && lead < rows.length ? lead : 0
  const count = selectedCount(selection)

  // Shift extends from the row gone to before, Cmd (Ctrl) picks one by one.
  const click = (e: MouseEvent, row: number) => {
    // A button in a cell keeps its own click.
    if ((e.target as Element).closest("button")) return
    const pick = e.metaKey || e.ctrlKey
    if (e.shiftKey) {
      onSelect((pick ? addRange : extend)(selection, row))
    } else {
      onSelect(pick ? toggle(selection, row) : only(row))
    }
    // For the keys: a click with a modifier does not move the focus itself.
    e.currentTarget
      .closest<HTMLElement>("[data-rows]")
      ?.focus({ preventScroll: true })
  }

  // Only while the table itself has the focus: a button in a cell keeps its keys.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return
    const command = e.metaKey || e.ctrlKey
    const key = e.key.toLowerCase()
    if (command && key === "a") {
      onSelect(all(set.rowCount, selection?.lead ?? firstRow))
    } else if (command && key === "c" && selection) {
      // Text selected by dragging is copied as usual.
      if (window.getSelection()?.toString()) return
      onCopy("tsv", selection.spans)
    } else if (command) {
      return
    } else if (key === " ") {
      setPanel(!panel)
    } else if (key === "escape" && (panel || selection)) {
      if (panel) setPanel(false)
      else onSelect(null)
    } else if (key === "arrowdown" || key === "arrowup") {
      const by = key === "arrowdown" ? 1 : -1
      const next = selection
        ? Math.min(Math.max(selection.lead + by, 0), set.rowCount - 1)
        : firstRow
      onSelect(e.shiftKey ? extend(selection, next) : only(next))
      onGoTo(next)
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
            data-rows
            onKeyDown={onKeyDown}
            // Under the last row, a click selects nothing.
            onClick={(e) => {
              if (e.target === e.currentTarget) onSelect(null)
            }}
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
                    aria-selected={isSelected(selection, firstRow + r)}
                    className="aria-selected:bg-ps-link/15"
                    onClick={(e) => click(e, firstRow + r)}
                    // Shift and Cmd pick rows, not text.
                    onMouseDown={(e) => {
                      if (e.shiftKey || e.metaKey || e.ctrlKey)
                        e.preventDefault()
                    }}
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
                          onContextMenu={() => {
                            setTarget({ column: c, row, at: firstRow + r })
                            // As in the Finder: outside the selection, the row
                            // clicked becomes it.
                            if (!isSelected(selection, firstRow + r))
                              onSelect(only(firstRow + r))
                          }}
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
              {/* With several rows selected, the items for them take over. */}
              {count <= 1 && (
                <>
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
                  <ContextMenuItem
                    onSelect={() => {
                      const at = target.at ?? 0
                      onCopy("insert", [{ from: at, to: at }])
                    }}
                  >
                    {text.copyRowAsSql}
                  </ContextMenuItem>
                </>
              )}
            </>
          )}
          {target?.row && selection && count > 1 && (
            <>
              {(["csv", "json", "insert"] as const).map((format) => (
                <ContextMenuItem
                  key={format}
                  onSelect={() => onCopy(format, selection.spans)}
                >
                  {text.copyRowsAs(count, text.copyAs[format])}
                </ContextMenuItem>
              ))}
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
