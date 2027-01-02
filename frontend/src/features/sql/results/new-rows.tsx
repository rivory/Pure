import { useEffect, useRef, useState, type RefObject } from "react"
import { Plus, X } from "lucide-react"
import type { ResultSet } from "@/api"
import { isMac } from "@/shared/lib/platform"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { ContextMenuItem } from "@/shared/ui/context-menu"
import { Kbd } from "@/shared/ui/kbd"
import { Cell, type Expanded } from "./cell"
import { CellEditor } from "./cell-editor"
import { isNumericType } from "./format-cell"
import type { Selection } from "./selection"
import { useStagedStore, type StagedRow, type StagedRows } from "./staged-store"
import { sayWhyNot, whyNotNew, type Edit, type Editing } from "./use-editing"

// The new rows of a result: they wait under the rows that were read, on every
// page, until they are applied. They have no place in the result yet, so they are
// neither sorted, searched nor selected with the others.

const text = strings.editing

const reveal = (cell: HTMLElement | null) =>
  cell?.scrollIntoView({ block: "nearest", inline: "nearest" })

// Where to start filling a row in: a column the database has no value for, then
// one that is not the key.
function firstColumn(edit: Edit, row: StagedRow): number | undefined {
  const at = (ok: (c: Edit["columns"][number], i: number) => boolean) =>
    edit.columns.findIndex((c, i) => c.insertable && !row.cells[i] && ok(c, i))
  return [at((c) => !c.default), at((c) => !c.key), at(() => true)].find(
    (i) => i >= 0,
  )
}

const idsOf = (staged: StagedRows = {}) =>
  Object.keys(staged)
    .filter((id) => staged[Number(id)].added)
    .map(Number)

// The new row gone to, and what the keys of the table do with it.
export function useNewRows({
  setId,
  editing,
  selection,
  lastColumn,
  onOpen,
  onPick,
}: {
  setId: string
  editing: Editing | undefined
  // The rows selected among those that were read. There is no new row gone to
  // while there are any.
  selection: Selection | undefined
  // The column clicked last.
  lastColumn: RefObject<number | null>
  onOpen: (row: number, column: number) => void
  onPick: () => void
}) {
  const [at, setAt] = useState<number | null>(null)
  const ids = idsOf(editing?.staged)
  const picked = !selection && at !== null && ids.includes(at) ? at : null

  const pick = (id: number | null) => {
    setAt(id)
    if (id !== null) onPick()
  }

  const open = (id: number, column: number) => {
    if (!editing) return
    const reason = whyNotNew(editing.edit, column)
    if (reason === null) onOpen(id, column)
    else sayWhyNot(reason)
  }

  // A row just added is gone to, and its first cell is opened. A copy is not: the
  // menu it came from gives the focus back to the table, which would close the field.
  const opening = useStagedStore((s) => s.opening)
  const added = useRef({ pick, onOpen, editing })
  added.current = { pick, onOpen, editing }
  useEffect(() => {
    if (opening?.setId !== setId) return
    useStagedStore.setState({ opening: null })
    const { pick, onOpen, editing } = added.current
    const row = editing?.staged[opening.row]
    if (!editing || !row) return
    pick(opening.row)
    if (!opening.empty) return
    const column = firstColumn(editing.edit, row)
    if (column !== undefined) onOpen(opening.row, column)
  }, [opening, setId])

  // A key pressed on the table. `atEnd` says that the last row of the result is
  // the one gone to. "above" means that the row before the first new one is next.
  const onKey = (key: string, atEnd: boolean): "done" | "above" | null => {
    if (picked === null) {
      if (key !== "arrowdown" || !atEnd || ids.length === 0) return null
      pick(ids[0])
      return "done"
    }
    const i = ids.indexOf(picked)
    if (key === "arrowdown") pick(ids[Math.min(i + 1, ids.length - 1)])
    else if (key === "arrowup") {
      if (i === 0) {
        setAt(null)
        return "above"
      }
      pick(ids[i - 1])
    } else if (key === "f2") {
      const staged = editing?.staged[picked]
      if (editing && staged)
        open(
          picked,
          lastColumn.current ?? firstColumn(editing.edit, staged) ?? 0,
        )
    } else if (key === "delete" || key === "backspace") {
      setAt(ids[i + 1] ?? ids[i - 1] ?? null)
      editing?.discardRow(picked)
    } else if (key === "escape") setAt(null)
    else return null
    return "done"
  }

  return { ids, picked, pick, open, onKey }
}

// What a cell says while nothing was given for it, and why.
function unset(edit: Edit, column: number): { label: string; title: string } {
  const can = edit.columns[column]
  if (!can?.insertable) {
    return {
      // An expression is no column of the table, so it has no value to come.
      label: can?.attnum ? text.unset.auto : "",
      title: can?.insertReason ?? "",
    }
  }
  if (can.default)
    return { label: text.unset.default, title: text.unsetDefault(can.default) }
  return can.notNull
    ? { label: text.unset.required, title: text.unsetRequired }
    : { label: text.unset.default, title: text.unsetNull }
}

export function NewRows({
  set,
  editing,
  rows,
  open,
  box,
  onClick,
  onClose,
  onExpand,
  onMenu,
}: {
  set: ResultSet
  editing: Editing
  rows: ReturnType<typeof useNewRows>
  // The cell being edited.
  open: { row: number; column: number } | null
  // The box that holds the content of a column.
  box: (column: number) => object
  onClick: (row: number, column: number | null) => void
  onClose: (keyboard: boolean) => void
  onExpand: (expanded: Expanded) => void
  onMenu: (row: number, column: number) => void
}) {
  const { edit, staged } = editing

  // The next cell that can be filled in, or the table when none is left.
  const tab = (id: number, from: number, by: 1 | -1) => {
    for (let c = from + by; c >= 0 && c < set.columns.length; c += by) {
      if (whyNotNew(edit, c) === null) return rows.open(id, c)
    }
  }

  return rows.ids.map((id, i) => {
    const row = staged[id]
    const n = i + 1
    const picked = rows.picked === id
    const shade = picked ? "bg-ps-link/15" : "bg-ps-raise"
    return (
      <tr
        key={id}
        data-new-row
        aria-selected={picked}
        aria-label={text.newRow(n)}
        ref={picked ? reveal : undefined}
        className="group/row scroll-mt-10"
        onClick={(e) => {
          if ((e.target as Element).closest("button, textarea")) return
          const cell = (e.target as Element).closest<HTMLElement>(
            "td[data-column]",
          )
          onClick(id, cell ? Number(cell.dataset.column) : null)
        }}
      >
        <td
          className={cn(
            "h-7 border-b border-ps-line pl-2 pr-1 text-right text-ps-warn shadow-[inset_2px_0_0_var(--ps-warn)]",
            shade,
          )}
        >
          <span className="flex items-center justify-end gap-0.5">
            <span title={text.newRow(n)}>{text.newRowMark(n)}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-5 flex-none text-ps-muted"
              title={text.discardNewRow}
              aria-label={text.discardNewRowN(n)}
              onClick={() => {
                editing.discardRow(id)
                // The button goes with its row.
                onClose(true)
              }}
            >
              <X className="size-3" />
            </Button>
          </span>
        </td>
        {set.columns.map((column, c) => {
          const given = row.cells[c]
          const none = unset(edit, c)
          const editingIt = open?.row === id && open.column === c
          return (
            <td
              key={c}
              data-column={c}
              data-staged={given ? "new" : undefined}
              title={given ? undefined : none.title}
              ref={editingIt ? reveal : undefined}
              onDoubleClick={(e) => {
                if (!(e.target as Element).closest("button, textarea"))
                  rows.open(id, c)
              }}
              onContextMenu={() => {
                onClick(id, c)
                onMenu(id, c)
              }}
              className={cn(
                "h-7 whitespace-nowrap border-b border-ps-line px-3",
                isNumericType(column.typeName) && "text-right",
                shade,
                given && "text-ps-warn",
              )}
            >
              {editingIt ? (
                <CellEditor
                  initial={given ? given.value : ""}
                  placeholder={given ? undefined : none.label}
                  label={text.newCellLabel(column.name, n)}
                  // There is no old value to go back to: an empty text is one.
                  onStage={(value) => editing.stage(id, c, value, undefined)}
                  onClose={onClose}
                  onTab={(by) => tab(id, c, by)}
                />
              ) : (
                <div {...box(c)}>
                  {given ? (
                    <Cell
                      value={given.value}
                      typeName={column.typeName}
                      column={column.name}
                      row={n}
                      onExpand={onExpand}
                    />
                  ) : (
                    <span className="truncate italic text-ps-muted">
                      {none.label}
                    </span>
                  )}
                </div>
              )}
            </td>
          )
        })}
        <td aria-hidden className={cn("border-b border-ps-line", shade)} />
      </tr>
    )
  })
}

// The items of the right-click menu for a new row.
export function NewRowItems({
  editing,
  id,
  column,
}: {
  editing: Editing
  id: number
  column: number
}) {
  const can = editing.edit.columns[column]
  const given = editing.staged[id]?.cells[column]
  return (
    <>
      <ContextMenuItem
        disabled={!can?.insertable || can.notNull || given?.value === null}
        onSelect={() => editing.stage(id, column, null, undefined)}
      >
        {text.setNull}
      </ContextMenuItem>
      {given && (
        <ContextMenuItem onSelect={() => editing.undo(id, column)}>
          {text.useDefault}
        </ContextMenuItem>
      )}
      <ContextMenuItem onSelect={() => editing.discardRow(id)}>
        {text.discardNewRow}
        <Kbd aria-hidden className="ml-auto">
          {isMac ? "⌫" : "Del"}
        </Kbd>
      </ContextMenuItem>
    </>
  )
}

// Over the rows, when the result takes new ones.
export function AddRowButton({
  tabId,
  set,
  disabled,
  alone,
}: {
  tabId: string
  set: ResultSet
  disabled: boolean
  // Nothing else is on its side of the line.
  alone: boolean
}) {
  if (!set.edit?.canInsert || set.edit.reason) return null
  return (
    <Button
      type="button"
      variant="ghost"
      className={cn("h-7 flex-none gap-1 px-2 text-xs", alone && "ml-auto")}
      title={text.addRowHint}
      disabled={disabled}
      onClick={() => useStagedStore.getState().stageInsert(tabId, set.id)}
    >
      <Plus className="size-3.5" />
      {text.addRow}
    </Button>
  )
}
