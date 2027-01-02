import { create } from "zustand"
import { query, toAppError, type Change, type Review } from "@/api"
import { strings } from "@/shared/strings"
import { toastFailure, toastInfo } from "@/shared/toast"

// The changes made to rows on screen that wait to be reviewed. A row is named by
// its result set and by its number as it was read, so a sort or another page does
// not move a change to another row. Nothing here is saved across restarts.

const text = strings.editing

// null is NULL, "" an empty text.
export type CellValue = string | null

export interface StagedCell {
  value: CellValue
  // What the cell held, to tell when a change is undone by hand. It is unknown
  // when NULL was set without reading the whole value first.
  original: CellValue | undefined
}

export interface StagedRow {
  cells: Record<number, StagedCell>
  deleted: boolean
  // It is a new row: its cells are the values given, and the columns without one
  // get their default. Its number is below zero, as no row read has it.
  added?: boolean
}

// New rows are in the order they were added.
export type StagedRows = Record<number, StagedRow>

// The changes under review. They are the ones applied, as the user read them.
export interface Reviewing {
  tabId: string
  setId: string
  changes: Change[]
  review: Review
  applying: boolean
  // Why the last try wrote nothing, and which change it was about (-1 for none).
  // `detail` is what the database adds, such as the value that is there already.
  failed: { index: number; message: string; detail?: string } | null
  // Production asks once more, about this SQL.
  confirm: string | null
}

interface StagedState {
  sets: Record<string, { tabId: string; rows: StagedRows }>
  stageCell: (
    at: { tabId: string; setId: string; row: number; column: number },
    value: CellValue,
    original: CellValue | undefined,
  ) => void
  stageDelete: (tabId: string, setId: string, rows: number[]) => void
  // Adds a new row, with these values if it is a copy, and has the table go to it.
  stageInsert: (
    tabId: string,
    setId: string,
    values?: Record<number, CellValue>,
  ) => void
  // Takes a new row away.
  unstageInsert: (setId: string, row: number) => void
  // The new row that the table is to go to. An empty one is opened to be filled in.
  opening: { setId: string; row: number; empty: boolean } | null
  // Takes back a delete, or else the change of a cell. A cell of a new row gets
  // its default again.
  undo: (setId: string, row: number, column: number) => void
  discard: (setId: string) => void
  // The tab is closed: its results go with its session.
  forget: (tabId: string) => void
  // The user is asked before the changes of a tab are thrown away for `then`.
  asking: { tabId: string; then: () => void } | null
  ask: (asking: StagedState["asking"]) => void
  reviewing: Reviewing | null
}

// The most rows changed at once; the backend refuses more.
export const MAX_ROWS = 1000

const emptyRow: StagedRow = { cells: {}, deleted: false }

export const useStagedStore = create<StagedState>((set, get) => {
  // Puts the rows of a set in place of what was staged. The backend keeps the
  // result while there are any.
  const put = (tabId: string, setId: string, rows: StagedRows) => {
    const before = get().sets[setId]
    const kept: StagedRows = {}
    for (const [row, staged] of Object.entries(rows)) {
      if (
        staged.deleted ||
        staged.added ||
        Object.keys(staged.cells).length > 0
      )
        kept[Number(row)] = staged
    }
    const count = Object.keys(kept).length
    if (count > MAX_ROWS) {
      toastInfo(text.tooMany(MAX_ROWS))
      return false
    }
    const sets = { ...get().sets }
    if (count > 0) sets[setId] = { tabId, rows: kept }
    else delete sets[setId]
    set({ sets })

    if (!before && count > 0) {
      query.hold(setId, true).catch((e: unknown) => {
        // Gone already, to free memory: nothing can be applied to it.
        const error = toAppError(e)
        get().discard(setId)
        toastFailure(
          text.stageFailed,
          error.code === "NOT_FOUND" ? strings.sql.evicted : error.message,
        )
      })
    } else if (before && count === 0) {
      query.hold(setId, false).catch(() => undefined)
    }
    return true
  }

  return {
    sets: {},
    stageCell: ({ tabId, setId, row, column }, value, original) => {
      const rows = get().sets[setId]?.rows ?? {}
      const { cells, ...rest } = rows[row] ?? emptyRow
      const first = cells[column]?.original
      const was = first === undefined ? original : first
      const next = { ...cells, [column]: { value, original: was } }
      if (value === was) delete next[column]
      put(tabId, setId, { ...rows, [row]: { ...rest, cells: next } })
    },
    stageDelete: (tabId, setId, ids) => {
      const rows = { ...get().sets[setId]?.rows }
      for (const id of ids) {
        rows[id] = { ...(rows[id] ?? emptyRow), deleted: true }
      }
      put(tabId, setId, rows)
    },
    stageInsert: (tabId, setId, values) => {
      const rows = get().sets[setId]?.rows ?? {}
      const row = Math.min(0, ...Object.keys(rows).map(Number)) - 1
      const cells = Object.fromEntries(
        Object.entries(values ?? {}).map(([column, value]) => [
          column,
          { value, original: undefined },
        ]),
      )
      const next = { ...rows, [row]: { cells, deleted: false, added: true } }
      if (put(tabId, setId, next))
        set({ opening: { setId, row, empty: !values } })
    },
    unstageInsert: (setId, row) => {
      const staged = get().sets[setId]
      if (!staged?.rows[row]?.added) return
      const rows = { ...staged.rows }
      delete rows[row]
      put(staged.tabId, setId, rows)
    },
    opening: null,
    undo: (setId, row, column) => {
      const staged = get().sets[setId]
      const now = staged?.rows[row]
      if (!now) return
      const cells = { ...now.cells }
      if (!now.deleted) delete cells[column]
      put(staged.tabId, setId, {
        ...staged.rows,
        [row]: { ...now, cells, deleted: false },
      })
    },
    discard: (setId) => {
      const staged = get().sets[setId]
      if (staged) put(staged.tabId, setId, {})
    },
    forget: (tabId) =>
      set(({ sets, asking, reviewing }) => ({
        sets: Object.fromEntries(
          Object.entries(sets).filter(([, staged]) => staged.tabId !== tabId),
        ),
        asking: asking?.tabId === tabId ? null : asking,
        reviewing: reviewing?.tabId === tabId ? null : reviewing,
      })),
    asking: null,
    ask: (asking) => set({ asking }),
    reviewing: null,
  }
})

// How many changes there are: each cell counts, and a deleted or a new row counts
// once.
export const countRows = (rows: StagedRows = {}) =>
  Object.values(rows).reduce(
    (n, row) =>
      n + (row.deleted || row.added ? 1 : Object.keys(row.cells).length),
    0,
  )

export const stagedCount = (tabId: string) =>
  Object.values(useStagedStore.getState().sets)
    .filter((staged) => staged.tabId === tabId)
    .reduce((n, staged) => n + countRows(staged.rows), 0)

// The changes of a result set as the backend takes them.
export function changesOf(setId: string): Change[] {
  const rows = useStagedStore.getState().sets[setId]?.rows ?? {}
  return Object.entries(rows).map(([row, staged]) =>
    staged.deleted
      ? { resultId: setId, row: Number(row), kind: "delete" }
      : {
          resultId: setId,
          row: Number(row),
          kind: staged.added ? "insert" : "update",
          set: Object.entries(staged.cells).map(([column, cell]) => ({
            column: Number(column),
            value: cell.value,
          })),
        },
  )
}

// Throws away the changes of a tab whose connection was lost, and says so.
export function dropStaged(tabId: string): void {
  const count = stagedCount(tabId)
  useStagedStore.getState().forget(tabId)
  if (count > 0) toastInfo(text.droppedTitle(count), text.droppedBody)
}

// Throws them away because the user agreed to.
export function discardTab(tabId: string): void {
  const { sets, discard } = useStagedStore.getState()
  for (const [setId, staged] of Object.entries(sets)) {
    if (staged.tabId === tabId) discard(setId)
  }
}
