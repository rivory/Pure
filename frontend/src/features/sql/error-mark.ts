import { useEffect } from "react"
import { setDiagnostics } from "@codemirror/lint"
import type { EditorView } from "@codemirror/view"
import { byteLength, indexOfByte, lineAndColumn } from "./byte-offset"
import type { TabRun } from "./session-store"

// Where the server's error is in the editor, to underline it and to go to it.

export interface ErrorMark {
  from: number
  to: number
  line: number
  message: string
}

// A word, a quoted name or a string, else one character.
const TOKEN = /^(?:[A-Za-z0-9_$\u0080-￿]+|"[^"\n]*"?|'[^'\n]*'?|.)/

// The error on screen, of the last run or of the plan, and the text it is about.
function shownError(run: TabRun) {
  if (run.phase === "running") return null
  if (run.plan && run.plan.shown !== "rows") {
    const { error, sql, before } = run.plan
    return { error, sql, before }
  }
  if (run.phase !== "done") return null
  const error = run.result?.statements.find((s) => s.error)?.error
  return { error, sql: run.sql, before: run.sqlBefore }
}

// The mark of the failed statement, or null when it has no position or the text
// that was run has been edited since: the position would be wrong.
export function errorMark(text: string, run: TabRun): ErrorMark | null {
  const shown = shownError(run)
  const error = shown?.error
  if (!error || error.position < 0) return null
  const ran = shown.before + shown.sql
  // Typing straight after it changes the statement too.
  if (!text.startsWith(ran) || !/^(?:$|[\s;])/.test(text.slice(ran.length)))
    return null

  const byte = byteLength(shown.before) + error.position
  let from = indexOfByte(text, byte)
  // "at end of input": there is nothing after it to underline.
  if (from >= text.length) from = text.trimEnd().length - 1
  if (from < 0) return null
  const token = TOKEN.exec(text.slice(from))?.[0] ?? ""

  return {
    from,
    to: from + Math.max(token.length, 1),
    line: lineAndColumn(text, byte).line,
    message: error.message,
  }
}

// Underlines the mark in the editor, and removes it when there is none.
export function useErrorMark(view: EditorView | null, mark: ErrorMark | null) {
  const from = mark?.from
  const to = mark?.to
  const message = mark?.message

  useEffect(() => {
    if (!view) return
    const end = view.state.doc.length
    view.dispatch(
      setDiagnostics(
        view.state,
        from === undefined || to === undefined || to > end
          ? []
          : [{ from, to, severity: "error", message: message ?? "" }],
      ),
    )
  }, [view, from, to, message])
}

// Puts the cursor on the mark and shows it.
export function goToMark(view: EditorView, mark: ErrorMark) {
  view.dispatch({
    selection: { anchor: Math.min(mark.from, view.state.doc.length) },
    scrollIntoView: true,
  })
  view.focus()
}
