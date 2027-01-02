import { query, toAppError, type ResultSet } from "@/api"
import { strings } from "@/shared/strings"
import { toastFailure, toastInfo } from "@/shared/toast"
import { loseSession } from "../run-controller"
import { useSessionStore } from "../session-store"
import { useTabsStore } from "../tabs-store"
import type { Span } from "./selection"
import { useStagedStore, type CellValue, type StagedRows } from "./staged-store"

const text = strings.editing

export type Edit = NonNullable<ResultSet["edit"]>

// What the table needs to edit its rows. A row is named by its number as it was
// read, which is not its place on screen.
export interface Editing {
  edit: Edit
  staged: StagedRows
  // The numbers of the rows on screen.
  rowIds: number[]
  // Whether the grid's value is all of what the cell holds.
  exact: (column: number, value: unknown) => boolean
  // Reads the whole value. Null when it could not, which was said.
  read: (row: number, column: number) => Promise<string | null>
  stage: (
    row: number,
    column: number,
    value: CellValue,
    original: CellValue | undefined,
  ) => void
  removeRow: (row: number) => void
  // The rows selected, by their place in the order on screen.
  removeSpans: (spans: Span[]) => Promise<void>
  undo: (row: number, column: number) => void
  // Adds a new row with the values of this one, but those of its key.
  duplicate: (row: number) => Promise<void>
  // Takes a new row away.
  discardRow: (row: number) => void
}

// The types whose value on screen is the text PostgreSQL has for it. The others
// may be cut or written another way, so they are read again to be edited. A type
// with no name (an enum) comes as its own text.
const EXACT = new Set(["text", "varchar", "bool", "int2", "int4", "int8", ""])

const noRows: StagedRows = {}

// The read that goes on, by tab. A session does one thing at a time, so a cell
// opened while another is read waits for it.
const reads = new Map<string, Promise<unknown>>()

function inTurn<T>(tabId: string, read: () => Promise<T>): Promise<T> {
  const next = (reads.get(tabId) ?? Promise.resolve()).then(read, read)
  const done = () => {
    if (reads.get(tabId) === next) reads.delete(tabId)
  }
  reads.set(tabId, next)
  next.then(done, done)
  return next
}

export function useEditing(
  tabId: string,
  set: ResultSet,
  rowIds: number[],
): Editing | undefined {
  const staged = useStagedStore((s) => s.sets[set.id]?.rows) ?? noRows
  const { edit } = set
  if (!edit) return undefined

  const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId)
  const database = tab?.kind === "query" ? tab.database : ""
  const { stageCell, stageDelete, stageInsert, unstageInsert, undo } =
    useStagedStore.getState()
  // Runs a read of the table on the session of the tab, and says when it fails.
  const ask = async <T>(
    read: (sessionId: string) => Promise<T>,
    failed: string,
  ): Promise<T | null> => {
    const sessionId = useSessionStore.getState().runs[tabId]?.sessionId
    if (!sessionId) return null
    try {
      return await inTurn(tabId, () => read(sessionId))
    } catch (e) {
      const error = toAppError(e)
      // Not an answer about the row: the connection is gone.
      if (error.code === "CONN_REFUSED") loseSession(tabId, error, database)
      else toastFailure(failed, error.message)
      return null
    }
  }
  return {
    edit,
    staged,
    rowIds,
    exact: (column, value) =>
      typeof value !== "object" &&
      EXACT.has(set.columns[column]?.typeName ?? "?"),
    read: (row, column) =>
      ask((id) => query.cellText(id, set.id, row, column), text.readFailed),
    stage: (row, column, value, original) =>
      stageCell({ tabId, setId: set.id, row, column }, value, original),
    removeRow: (row) => stageDelete(tabId, set.id, [row]),
    removeSpans: async (spans) => {
      const sort = useSessionStore.getState().runs[tabId]?.sort[set.id]
      try {
        const ids = await query.rowIds(
          set.id,
          sort?.column ?? -1,
          sort?.desc ?? false,
          spans,
        )
        stageDelete(tabId, set.id, ids)
      } catch (e) {
        toastFailure(text.stageFailed, toAppError(e).message)
      }
    },
    undo: (row, column) => undo(set.id, row, column),
    duplicate: async (row) => {
      const values = await ask(
        (id) => query.rowValues(id, set.id, row),
        text.duplicateFailed,
      )
      if (!values) return
      // The copy is of what is on screen, so of the changes staged too. A column
      // can be there twice, and its value is then in the first one.
      const changed = useStagedStore.getState().sets[set.id]?.rows[row]?.cells
      const attnum = (column: number) => edit.columns[column]?.attnum
      stageInsert(
        tabId,
        set.id,
        Object.fromEntries(
          values.map(({ column, value }) => {
            const at = Object.keys(changed ?? {}).find(
              (c) => attnum(Number(c)) === attnum(column),
            )
            return [column, at ? changed[Number(at)].value : value]
          }),
        ),
      )
    },
    discardRow: (row) => unstageInsert(set.id, row),
  }
}

// Why a cell cannot be edited, or null when it can.
export function whyNot(edit: Edit, column: number): string | null {
  if (edit.reason) return edit.reason
  const can = edit.columns[column]
  return can?.editable ? null : (can?.reason ?? "")
}

// Why a new row cannot be given a value in a column, or null when it can.
export function whyNotNew(edit: Edit, column: number): string | null {
  const can = edit.columns[column]
  return can?.insertable ? null : (can?.insertReason ?? "")
}

export const sayWhyNot = (reason: string) =>
  toastInfo(text.readOnlyTitle, reason, "read-only-cell")
