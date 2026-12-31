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
  const { stageCell, stageDelete, undo } = useStagedStore.getState()
  return {
    edit,
    staged,
    rowIds,
    exact: (column, value) =>
      typeof value !== "object" &&
      EXACT.has(set.columns[column]?.typeName ?? "?"),
    read: async (row, column) => {
      const sessionId = useSessionStore.getState().runs[tabId]?.sessionId
      if (!sessionId) return null
      try {
        return await inTurn(tabId, () =>
          query.cellText(sessionId, set.id, row, column),
        )
      } catch (e) {
        const error = toAppError(e)
        // Not an answer about the cell: the connection is gone.
        if (error.code === "CONN_REFUSED") loseSession(tabId, error, database)
        else toastFailure(text.readFailed, error.message)
        return null
      }
    },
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
  }
}

// Why a cell cannot be edited, or null when it can.
export function whyNot(edit: Edit, column: number): string | null {
  if (edit.reason) return edit.reason
  const can = edit.columns[column]
  return can?.editable ? null : (can?.reason ?? "")
}

export const sayWhyNot = (reason: string) =>
  toastInfo(text.readOnlyTitle, reason, "read-only-cell")
