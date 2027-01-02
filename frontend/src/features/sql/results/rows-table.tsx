import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react"
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react"
import type { ResultSet } from "@/api"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu"
import { Kbd } from "@/shared/ui/kbd"
import { copy } from "@/shared/lib/copy"
import { isMac } from "@/shared/lib/platform"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { useFilterReason, type RowFilter } from "../filter-rows"
import { Cell, ValueDialog, type Expanded } from "./cell"
import { CellEditor, lineBreak } from "./cell-editor"
import {
  resultKey,
  useColumnWidths,
  UUID_WIDTH,
  type Width,
} from "./column-widths"
import { copyText, describeCell, isNumericType, typeLabel } from "./format-cell"
import { NewRowItems, NewRows, useNewRows } from "./new-rows"
import { ResizeHandle } from "./resize-handle"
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
import { sayWhyNot, whyNot, type Editing } from "./use-editing"

const text = strings.sql
const editText = strings.editing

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
  reveal: revealed,
  onSelect,
  onGoTo,
  onCopy,
  editing,
  filter,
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
  // The row to bring into sight once it is on screen.
  reveal?: number
  onSelect: (selection: Selection | null) => void
  // Turns to the page of a row.
  onGoTo: (row: number) => void
  onCopy: (format: CopyFormat, spans: Span[]) => void
  // What can be changed in the rows, and what was. Without it nothing can.
  editing?: Editing
  // Changes which rows the query gives, by the value of a cell.
  filter?: RowFilter
}) {
  // The value shown whole, when a cell was expanded.
  const [expanded, setExpanded] = useState<Expanded | null>(null)
  // What was right-clicked: a cell, or a column header (no row).
  const [target, setTarget] = useState<{
    column: number
    row?: unknown[]
    // Its number among all the rows.
    at?: number
    // What names it in a change.
    id?: number
    // It is a new row, named by id.
    isNew?: boolean
  } | null>(null)
  // The cell being edited, by the number that names its row.
  const [open, setOpen] = useState<{
    setId: string
    row: number
    column: number
  } | null>(null)
  // The column clicked last, for F2.
  const lastColumn = useRef<number | null>(null)
  const region = useRef<HTMLDivElement>(null)
  const column = target && set.columns[target.column]

  const count = selectedCount(selection)
  const focusTable = () => region.current?.focus({ preventScroll: true })
  const fresh = useNewRows({
    setId: set.id,
    editing,
    selection,
    lastColumn,
    onOpen: (row, column) => setOpen({ setId: set.id, row, column }),
    onPick: () => onSelect(null),
  })

  // Opens the editor on a cell of the page, or says why it cannot be.
  const edit = (r: number, column: number): void => {
    const id = editing?.rowIds[r]
    if (!editing || id === undefined || editing.staged[id]?.deleted) return
    const reason = whyNot(editing.edit, column)
    if (reason !== null) {
      sayWhyNot(reason)
      return
    }
    const value = rows[r][column]
    if (
      !editing.staged[id]?.cells[column] &&
      typeof value === "string" &&
      lineBreak(value) === null
    ) {
      sayWhyNot(editText.lineBreaks)
      return
    }
    setOpen({ setId: set.id, row: id, column })
  }

  // The next cell of the row that can be edited, or the table when none is left.
  const tab = (r: number, from: number, by: 1 | -1): void => {
    for (let c = from + by; c >= 0 && c < set.columns.length; c += by) {
      if (editing && whyNot(editing.edit, c) === null) return edit(r, c)
    }
  }

  const editor = (r: number, c: number, value: unknown) => {
    const id = editing?.rowIds[r]
    if (!editing || id === undefined) return null
    if (open?.setId !== set.id || open.row !== id || open.column !== c)
      return null
    const staged = editing.staged[id]?.cells[c]
    const initial = staged
      ? staged.value
      : value === null || value === undefined
        ? null
        : editing.exact(c, value)
          ? String(value)
          : undefined
    return (
      <CellEditor
        initial={initial}
        load={() => editing.read(id, c)}
        label={editText.cellLabel(set.columns[c]?.name ?? "", firstRow + r + 1)}
        onStage={(next, start) =>
          editing.stage(id, c, next, staged ? staged.original : start)
        }
        onClose={(keyboard) => {
          setOpen(null)
          if (keyboard) focusTable()
        }}
        onTab={(by) => tab(r, c, by)}
      />
    )
  }

  // Shift extends from the row gone to before, Cmd (Ctrl) picks one by one.
  const click = (e: MouseEvent, row: number) => {
    // A button in a cell keeps its own click.
    if ((e.target as Element).closest("button, textarea")) return
    const at = (e.target as Element).closest<HTMLElement>("td[data-column]")
    if (at) lastColumn.current = Number(at.dataset.column)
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
    const atEnd = (selection?.lead ?? -1) === set.rowCount - 1
    const onNew = command || e.shiftKey ? null : fresh.onKey(key, atEnd)
    if (onNew === "above") {
      if (rows.length > 0) onSelect(only(firstRow + rows.length - 1))
    } else if (onNew) {
      // Done with it.
    } else if (command && key === "a") {
      onSelect(all(set.rowCount, selection?.lead ?? firstRow))
    } else if (command && key === "c" && selection) {
      // Text selected by dragging is copied as usual.
      if (window.getSelection()?.toString()) return
      onCopy("tsv", selection.spans)
    } else if (command) {
      return
    } else if (key === "f2" && editing) {
      const r = (selection?.lead ?? firstRow) - firstRow
      const column =
        lastColumn.current ?? editing.edit.columns.findIndex((c) => c.editable)
      if (rows[r]) edit(r, Math.max(column, 0))
    } else if (
      // The Delete key of a Mac is Backspace.
      (key === "backspace" || key === "delete") &&
      editing &&
      selection
    ) {
      if (e.repeat || e.shiftKey || e.altKey) return
      if (editing.edit.canDelete) void editing.removeSpans(selection.spans)
      else sayWhyNot(editing.edit.reason || editText.noDelete)
    } else if (key === "escape" && selection) {
      onSelect(null)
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
            className="min-w-0 flex-1 overflow-auto outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ps-muted"
            ref={region}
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
                    // The whole row, so that it does not scroll sideways. The
                    // margin is for the names of the columns, which stay on top.
                    ref={firstRow + r === revealed ? reveal : undefined}
                    className="group/row scroll-mt-10 aria-selected:bg-ps-link/15"
                    onClick={(e) => click(e, firstRow + r)}
                    // Shift and Cmd pick rows, not text.
                    onMouseDown={(e) => {
                      if (e.shiftKey || e.metaKey || e.ctrlKey)
                        e.preventDefault()
                    }}
                  >
                    <td
                      className={cn(
                        "h-7 border-b border-ps-line px-3 text-right text-ps-muted",
                        editing?.staged[editing.rowIds[r]]?.deleted &&
                          "bg-ps-raise text-ps-warn shadow-[inset_2px_0_0_var(--ps-warn)]",
                      )}
                    >
                      {firstRow + r + 1}
                    </td>
                    {row.map((read, c) => {
                      const found = mark?.(firstRow + r, c)
                      const id = editing?.rowIds[r]
                      const change =
                        id === undefined ? undefined : editing?.staged[id]
                      const staged = change?.cells[c]
                      const cell = staged ? staged.value : read
                      const field = editor(r, c, read)
                      const typeName = set.columns[c]?.typeName ?? ""
                      return (
                        <td
                          key={c}
                          data-column={c}
                          data-found={found}
                          data-staged={
                            change?.deleted
                              ? "deleted"
                              : staged
                                ? "changed"
                                : undefined
                          }
                          title={
                            change?.deleted
                              ? editText.rowDeleted
                              : staged
                                ? editText.wasBefore(
                                    describeCell(read, typeName).text,
                                  )
                                : undefined
                          }
                          onDoubleClick={(e) => {
                            // A button in a cell keeps its own clicks.
                            if (
                              !(e.target as Element).closest("button, textarea")
                            )
                              edit(r, c)
                          }}
                          // Brought into sight when it is the one gone to.
                          ref={found === "current" ? reveal : undefined}
                          onContextMenu={() => {
                            setTarget({ column: c, row, at: firstRow + r, id })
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
                            (staged || change?.deleted) &&
                              "bg-ps-raise text-ps-warn",
                            // A deleted row has its mark once, at its number.
                            change?.deleted
                              ? "line-through"
                              : staged &&
                                  "shadow-[inset_2px_0_0_var(--ps-warn)]",
                          )}
                        >
                          {field ?? (
                            <div {...box(c)}>
                              <Cell
                                value={cell}
                                typeName={typeName}
                                column={set.columns[c]?.name ?? ""}
                                row={firstRow + r + 1}
                                onExpand={setExpanded}
                              />
                            </div>
                          )}
                        </td>
                      )
                    })}
                    <td aria-hidden className="border-b border-ps-line" />
                  </tr>
                ))}
                {editing && (
                  <NewRows
                    set={set}
                    editing={editing}
                    rows={fresh}
                    open={open?.setId === set.id ? open : null}
                    box={box}
                    onClick={(id, column) => {
                      if (column !== null) lastColumn.current = column
                      fresh.pick(id)
                      focusTable()
                    }}
                    onClose={(keyboard) => {
                      setOpen(null)
                      if (keyboard) focusTable()
                    }}
                    onExpand={setExpanded}
                    onMenu={(id, column) =>
                      setTarget({ column, id, isNew: true })
                    }
                  />
                )}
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
          {filter &&
            target?.row &&
            target.id !== undefined &&
            column?.filterable && (
              <FilterItems
                filter={filter}
                cell={{
                  resultId: set.id,
                  row: target.id,
                  column: target.column,
                }}
              />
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
          {editing && target?.isNew && target.id !== undefined && (
            <NewRowItems
              editing={editing}
              id={target.id}
              column={target.column}
            />
          )}
          {editing &&
            target?.row &&
            target.id !== undefined &&
            !editing.edit.reason && (
              <EditItems
                editing={editing}
                id={target.id}
                column={target.column}
                value={target.row?.[target.column]}
                selected={count > 1 ? selection : undefined}
              />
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
    </div>
  )
}

// The items of the right-click menu that filter the rows by the value of the cell.
function FilterItems({
  filter,
  cell,
}: {
  filter: RowFilter
  cell: { resultId: string; row: number; column: number }
}) {
  const reason = useFilterReason(filter.tabId)
  return (["include", "exclude"] as const).map((kind) => (
    <ContextMenuItem
      key={kind}
      disabled={reason !== null}
      onSelect={() => filter.change({ kind, ...cell })}
    >
      {text.filter[kind]}
    </ContextMenuItem>
  ))
}

// The items of the right-click menu that change the rows. They stage: nothing is
// written before the review.
function EditItems({
  editing,
  id,
  column,
  value,
  selected,
}: {
  editing: Editing
  id: number
  column: number
  // What the cell held when it was read.
  value: unknown
  // Several rows are selected: they are deleted together.
  selected?: Selection
}) {
  const { edit, staged } = editing
  const change = staged[id]
  const cell = change?.cells[column]
  const can = edit.columns[column]
  const isNull = cell ? cell.value === null : value === null
  return (
    <>
      <ContextMenuItem
        disabled={
          !can?.editable || can.notNull || isNull || change?.deleted === true
        }
        onSelect={() =>
          editing.stage(
            id,
            column,
            null,
            cell
              ? cell.original
              : editing.exact(column, value)
                ? String(value)
                : undefined,
          )
        }
      >
        {editText.setNull}
      </ContextMenuItem>
      {(cell || change?.deleted) && (
        <ContextMenuItem onSelect={() => editing.undo(id, column)}>
          {change?.deleted ? editText.undoDelete : editText.undoCell}
        </ContextMenuItem>
      )}
      {!selected && edit.canInsert && (
        <ContextMenuItem onSelect={() => void editing.duplicate(id)}>
          {editText.duplicateRow}
        </ContextMenuItem>
      )}
      <ContextMenuItem
        disabled={!edit.canDelete || (!selected && change?.deleted === true)}
        onSelect={() =>
          selected
            ? void editing.removeSpans(selected.spans)
            : editing.removeRow(id)
        }
      >
        {editText.deleteRows(selectedCount(selected) || 1)}
        <Kbd aria-hidden className="ml-auto">
          {isMac ? "⌫" : "Del"}
        </Kbd>
      </ContextMenuItem>
    </>
  )
}
