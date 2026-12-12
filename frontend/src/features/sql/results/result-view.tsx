import { useEffect, useState } from "react"
import { isMac } from "@/shared/lib/platform"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Skeleton } from "@/shared/ui/skeleton"
import type { TabRun } from "../session-store"
import { ErrorCard } from "./error-card"
import { RowsTable } from "./rows-table"
import { StatementList, statementSummary } from "./statement-list"

const text = strings.sql

export const cancelKey = isMac ? text.cancelKeyMac : text.cancelKeyOther

// How long a run goes before the running state shows. A query that answers
// faster than this goes straight to its result, with no flash in between.
export const SLOW_RUN_MS = 400

// True once `active` has lasted SLOW_RUN_MS.
export function useSlow(active: boolean): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!active) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), SLOW_RUN_MS)
    return () => clearTimeout(timer)
  }, [active])
  return active && slow
}

// Seconds since a run started, updated once a second while it runs.
function useElapsed(startedAt: number | null, active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return startedAt === null
    ? 0
    : Math.max(0, Math.floor((now - startedAt) / 1000))
}

// What the result area shows for the state of a tab's run: nothing before the
// first run, then the running line, the rows, the statements of a script, an
// error, or what to do next.
export function ResultView({
  run,
  onRunConfirmed,
  onDismissConfirm,
  onRunAgain,
}: {
  run: TabRun
  onRunConfirmed: () => void
  onDismissConfirm: () => void
  onRunAgain: () => void
}) {
  const seconds = useElapsed(run.startedAt, run.phase === "running")
  const slow = useSlow(run.phase === "running")

  if (run.needsConfirm) {
    return (
      <div
        role="alert"
        className="fr-in m-4 flex flex-col gap-2 rounded-xl border border-ps-warn p-4"
      >
        <span className="font-medium text-ps-warn">{text.confirmTitle}</span>
        <pre className="whitespace-pre-wrap font-mono text-sm text-ps-text">
          {run.needsConfirm.detail}
        </pre>
        <span className="text-ps-text2">{text.confirmBody}</span>
        <span className="flex gap-2">
          <Button type="button" variant="outline" onClick={onDismissConfirm}>
            {text.confirmCancel}
          </Button>
          <Button type="button" onClick={onRunConfirmed}>
            {text.confirmRun}
          </Button>
        </span>
      </div>
    )
  }

  switch (run.phase) {
    case "idle":
      return null

    case "running":
      // Until the run is slow, the last result stays as it was.
      if (!slow) {
        if (!run.result || run.error) return null
        const wasCancelled = run.result.statements.some(
          (st) => st.error?.code === "CANCELLED",
        )
        return wasCancelled ? (
          <Cancelled run={run} onRunAgain={onRunAgain} />
        ) : (
          <Done run={run} />
        )
      }
      return (
        <div role="status" className="flex flex-col gap-3 p-4">
          <span>{text.running(seconds, cancelKey)}</span>
          <Skeleton className="h-3 w-[96%]" />
          <Skeleton className="h-3 w-[88%]" />
          <Skeleton className="h-3 w-[92%]" />
          <Skeleton className="h-3 w-[74%]" />
        </div>
      )

    case "failed":
      return (
        <div
          role="alert"
          className="fr-in m-4 flex flex-col gap-2 rounded-xl border border-ps-err p-4"
        >
          <span className="font-medium text-ps-err">
            {run.sessionId === null && run.error?.code !== "VALIDATION"
              ? text.lostTitle
              : text.queryFailed}
          </span>
          <span className="text-ps-text2">{run.error?.message}</span>
          {run.sessionId === null && run.error?.code !== "VALIDATION" && (
            <span className="text-ps-text2">{text.lostBody}</span>
          )}
        </div>
      )

    case "cancelled":
      return <Cancelled run={run} onRunAgain={onRunAgain} />

    case "done":
      return <Done run={run} />
  }
}

function Done({ run }: { run: TabRun }) {
  const result = run.result
  if (!result) return null
  const statements = result.statements
  const failed = statements.find((s) => s.error)

  // One statement: its rows, its summary, or its error.
  if (statements.length === 1) {
    const [only] = statements
    if (only.error) return <ErrorCard error={only.error} sql={run.sql} />
    if (only.set) {
      const set = only.set
      return (
        <>
          <div className="flex-none px-4 py-2 text-xs text-ps-muted">
            {text.rowCount(set.rowCount, only.durationMs)}
            {set.rows.length < set.rowCount &&
              `. ${text.rowsLoaded(set.rows.length, set.rowCount)}`}
          </div>
          <RowsTable set={set} />
        </>
      )
    }
    return (
      <div role="status" className="px-4 py-2 text-ps-text2">
        {statementSummary(only)} · {Math.round(only.durationMs)} ms
      </div>
    )
  }

  // Several statements: one row each, and the rows of the last one that has any.
  const lastSet = [...statements].reverse().find((s) => s.set)?.set
  return (
    <>
      <div className="flex-none px-4 py-2 text-xs text-ps-muted">
        {failed
          ? text.multiFailHint(
              statements.length - 1,
              statements.length + result.skipped,
              result.durationMs,
            )
          : text.multiHint(statements.length, result.durationMs)}
      </div>
      <StatementList statements={statements} script={run.sql} />
      {failed?.error && (
        <>
          <div
            role="alert"
            className="fr-in m-4 flex flex-col gap-1 rounded-xl border border-ps-err px-4 py-3"
          >
            <span className="font-medium text-ps-err">
              {text.stoppedAt(failed.index + 1)}
            </span>
            <span className="text-ps-text2">
              {text.stoppedBody(
                failed.index + 1,
                result.skipped,
                result.txStatus === "idle",
              )}
            </span>
          </div>
          <ErrorCard error={failed.error} sql={run.sql} />
        </>
      )}
      {!failed && lastSet && <RowsTable set={lastSet} />}
    </>
  )
}

function Cancelled({
  run,
  onRunAgain,
}: {
  run: TabRun
  onRunAgain: () => void
}) {
  const failed = run.result?.statements.find(
    (s) => s.error?.code === "CANCELLED",
  )
  return (
    <div
      role="status"
      className="fr-in m-4 flex flex-col gap-2 rounded-xl border border-ps-line p-4"
    >
      <span className="font-medium">
        {text.cancelledAfter(Math.round((failed?.durationMs ?? 0) / 1000))}
      </span>
      <span className="text-ps-text2">
        {text.cancelledBody((failed?.index ?? 0) > 0, run.txStatus !== "idle")}
      </span>
      <span className="flex gap-2">
        <Button type="button" onClick={onRunAgain}>
          {text.runAgain}
        </Button>
      </span>
    </div>
  )
}
