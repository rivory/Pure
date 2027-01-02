import type { EditorView } from "@codemirror/view"
import { query, toAppError, type FilterChange } from "@/api"
import { strings } from "@/shared/strings"
import { toastFailure } from "@/shared/toast"
import { useStagedStore, stagedCount } from "./results/staged-store"
import { exportHasSession, loseSession, runTab } from "./run-controller"
import { useSessionStore, useTabRun, type TabRun } from "./session-store"
import { queryTextOf, useTabsStore } from "./tabs-store"

// Filtering the rows on screen. The SQL of the editor is the only state: a filter
// changes its WHERE, as an edit that undo takes back, and runs it.

// What the results need to change the filter of their rows.
export interface RowFilter {
  tabId: string
  change: (change: FilterChange) => void
}

// Whether the editor still holds the SQL that was run where it was, and that SQL
// does not go on after it: a part of a statement can be selected and run.
export function holdsRun(
  text: string,
  { sql, sqlBefore }: Pick<TabRun, "sql" | "sqlBefore">,
): boolean {
  const ran = sqlBefore + sql
  return (
    text.startsWith(ran) &&
    (ran.trimEnd().endsWith(";") || /^\s*(?:;|$)/.test(text.slice(ran.length)))
  )
}

async function filterRows(
  tabId: string,
  view: EditorView,
  database: string,
  change: FilterChange,
): Promise<void> {
  const now = () => useSessionStore.getState().runs[tabId]
  const run = now()
  const { doc } = view.state
  const free = () => {
    const { result, phase, txAction } = now() ?? {}
    return (
      result === run?.result &&
      phase !== "running" &&
      !txAction &&
      // Typed in since, or another tab was opened: the change is for what was
      // there.
      view.state.doc === doc &&
      view.dom.isConnected
    )
  }
  if (!run?.sessionId || !run.connectionKey || !free()) return
  if (!holdsRun(doc.toString(), run) || exportHasSession(tabId)) return
  const { sessionId, connectionKey, sqlBefore } = run

  let sql: string
  try {
    sql = await query.filter(sessionId, run.sql, change)
  } catch (e) {
    const error = toAppError(e)
    if (error.code === "CONN_REFUSED") loseSession(tabId, error, database)
    else toastFailure(strings.sql.filter.failed, error.message)
    return
  }

  const apply = () => {
    if (!free()) return
    write(view, sqlBefore.length, run.sql, sql)
    const set = run.result?.statements[0]?.set
    const sort = set && run.sort[set.id]
    void runTab(
      tabId,
      connectionKey,
      sql,
      false,
      database,
      sqlBefore,
      sort && { columns: set.columns, sort },
    )
  }
  if (stagedCount(tabId) > 0) {
    useStagedStore.getState().ask({ tabId, then: apply })
  } else if (!exportHasSession(tabId)) apply()
}

// Puts one SQL in place of another at a place of the editor. Only what differs is
// changed, so the cursor stays where it is.
function write(view: EditorView, at: number, before: string, after: string) {
  const shorter = Math.min(before.length, after.length)
  let start = 0
  while (start < shorter && before[start] === after[start]) start++
  let end = 0
  while (
    end < shorter - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++

  const { from, to } = view.state.selection.main
  view.dispatch({
    changes: {
      from: at + start,
      to: at + before.length - end,
      insert: after.slice(start, after.length - end),
    },
    // What was selected to be run is selected with its filter.
    selection:
      from === at && to === at + before.length
        ? { anchor: at, head: at + after.length }
        : undefined,
    userEvent: "input.filter",
  })
}

// The filter of the rows of a tab, or undefined while its editor is not there.
export const rowFilter = (
  tabId: string,
  view: EditorView | null,
  database: string,
): RowFilter | undefined =>
  view
    ? {
        tabId,
        change: (change) => void filterRows(tabId, view, database, change),
      }
    : undefined

// Why the filter of a tab cannot be changed now, or null when it can. It follows
// the text, so only what is small uses it: the rows are not drawn again when the
// SQL is edited.
export function useFilterReason(tabId: string): string | null {
  const run = useTabRun(tabId)
  const held = useTabsStore((s) => holdsRun(queryTextOf(s, tabId), run))
  if (run.txStatus === "failed") return strings.sql.filter.txFailed
  return held ? null : strings.sql.filter.edited
}
