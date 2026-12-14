import { useState } from "react"
import type { StatementResult } from "@/api"
import { Button } from "@/shared/ui/button"
import { strings } from "@/shared/strings"
import { byteLength, lineAndColumn } from "../byte-offset"

const text = strings.sql

// The text of a statement's error, the way psql prints it.
export function errorText(error: NonNullable<StatementResult["error"]>) {
  const lines = [`ERROR: ${error.message} (${error.sqlState})`]
  if (error.detail) lines.push(`DETAIL: ${error.detail}`)
  if (error.hint) lines.push(`HINT:  ${error.hint}`)
  return lines.join("\n")
}

export interface GoToError {
  line: number
  go: () => void
}

// A statement that failed: where, what the server said, and a way to copy it.
export function ErrorCard({
  error,
  sql,
  before = "",
  goTo,
}: {
  error: NonNullable<StatementResult["error"]>
  // The script that was run, to turn the position into a line and a column.
  sql: string
  // The editor's text before it, so that the line is one of the editor.
  before?: string
  // Set while the editor still holds the text that failed.
  goTo?: GoToError
}) {
  const [copied, setCopied] = useState(false)
  const title =
    error.position >= 0
      ? (() => {
          const { line, column } = lineAndColumn(
            before + sql,
            byteLength(before) + error.position,
          )
          return text.queryFailedAt(line, column)
        })()
      : text.queryFailed

  async function copy() {
    try {
      await navigator.clipboard.writeText(errorText(error))
      setCopied(true)
    } catch {
      // No clipboard: the text is on screen to select.
    }
  }

  return (
    <div
      role="alert"
      className="fr-in m-4 flex flex-col gap-2 rounded-xl border border-ps-err p-4"
    >
      <span className="font-medium text-ps-err">{title}</span>
      <pre
        data-native-menu
        className="whitespace-pre-wrap font-mono text-sm text-ps-text"
      >
        {errorText(error)}
      </pre>
      <span className="flex gap-2">
        {goTo && (
          <Button type="button" onClick={goTo.go}>
            {text.goToLine(goTo.line)}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={copy}>
          {copied ? text.copiedError : text.copyError}
        </Button>
      </span>
    </div>
  )
}
