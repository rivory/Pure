import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react"
import { isMac } from "@/shared/lib/platform"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Skeleton } from "@/shared/ui/skeleton"
import {
  select,
  setPageSize,
  showPage,
  showPlan,
  toggleSort,
} from "../run-controller"
import type { TabRun } from "../session-store"
import type { ResultSet } from "@/api"
import type { RowFilter } from "../filter-rows"
import { ErrorCard, type GoToError } from "./error-card"
import { collectNotices, NoticesTable } from "./notices-table"
import { CopyResultMenu, useCopyRows } from "./copy-result-menu"
import { ExportButton } from "./export-dialog"
import { FilterChips } from "./filter-chips"
import { selectedCount } from "./selection"
import { RowsFooter } from "./rows-footer"
import { RowsTable, type Mark } from "./rows-table"
import { AddRowButton } from "./new-rows"
import { StagedBar } from "./staged-bar"
import { useStagedStore } from "./staged-store"
import { useEditing } from "./use-editing"
import { openReview } from "../apply-controller"
import { ReviewDialog } from "../review-dialog"
import { FindBar, useFind } from "./find"
import { showSortNotice } from "./sort-notice"
import {
  StatementList,
  statementRows,
  statementSummary,
} from "./statement-list"
import { PlanView } from "./plan-view"
import { ResultTabs } from "./result-tabs"
import { TxLog } from "./tx-log"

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
export function ResultView(props: ResultViewProps) {
  const { run } = props
  // While a transaction is open, what it holds is listed above the last result.
  const logged = run.txStatus !== "idle" && run.txLog.length > 0
  const planShown = run.plan !== null && run.plan.shown !== "rows"
  return (
    <>
      {logged && (
        <TxLog
          entries={run.txLog}
          dropped={run.txLogDropped}
          // It takes all the room, unless there are rows or a plan to show under it.
          fill={!planShown && !run.result?.statements.some((s) => s.set)}
        />
      )}
      <ResultBody {...props} logged={logged} />
    </>
  )
}

interface ResultViewProps {
  tabId: string
  run: TabRun
  // Changes the filter of the rows, from a cell or from the conditions.
  filter?: RowFilter
  goToError?: GoToError
  onRunAgain: () => void
  onAnalyze: () => void
}

function ResultBody({
  tabId,
  run,
  filter,
  goToError,
  onRunAgain,
  onAnalyze,
  logged,
}: ResultViewProps & { logged: boolean }) {
  const seconds = useElapsed(run.startedAt, run.phase === "running")
  const slow = useSlow(run.phase === "running")
  const stagedSet = useStagedStore(
    ({ sets }) =>
      Object.keys(sets).find((id) => sets[id].tabId === tabId) ?? "",
  )

  if (run.plan && run.plan.shown !== "rows" && !slow) {
    return (
      // The plan hides the rows, not the changes that wait on them.
      <StagedArea tabId={tabId} setId={stagedSet}>
        <PlanView
          plan={run.plan}
          hasRows={run.result !== null || run.error !== null}
          txOpen={run.txStatus !== "idle"}
          goToError={goToError}
          onShow={(shown) => showPlan(tabId, shown)}
          onAnalyze={onAnalyze}
        />
      </StagedArea>
    )
  }
  // The way back to the plan, for a result with no line above it.
  const onPlan = planOf(tabId, run)
  const bar = onPlan && (
    <ResultHeader
      hint=""
      noticeCount={0}
      view="rows"
      onView={() => undefined}
      onPlan={onPlan}
    />
  )

  // Also without rows and after an error, to take a wrong condition away.
  const ran = run.result?.statements ?? []
  const chips = filter &&
    ran.length === 1 &&
    (ran[0].set || ran[0].error) &&
    !run.result?.skipped && <FilterChips sql={run.sql} filter={filter} />

  switch (run.phase) {
    case "idle":
      return bar || null

    case "running":
      // Until the run is slow, the last result stays as it was.
      if (!slow) {
        if (!run.result || run.error) return null
        const wasCancelled = run.result.statements.some(
          (st) => st.error?.code === "CANCELLED",
        )
        return wasCancelled ? (
          <>
            {bar}
            {chips}
            <Cancelled run={run} onRunAgain={onRunAgain} />
          </>
        ) : (
          <Done
            tabId={tabId}
            run={run}
            filter={filter}
            chips={chips}
            goToError={goToError}
            logged={logged}
          />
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
      // A lost connection is shown by the banner at the top of the tab.
      if (run.lost) return bar || null
      return (
        <>
          {bar}
          <div
            role="alert"
            className="fr-in m-4 flex flex-col gap-2 rounded-lg border border-ps-err p-4"
          >
            <span className="font-medium text-ps-err">{text.queryFailed}</span>
            <span className="text-ps-text2">{run.error?.message}</span>
          </div>
        </>
      )

    case "cancelled":
      return (
        <>
          {bar}
          {chips}
          <Cancelled run={run} onRunAgain={onRunAgain} />
        </>
      )

    case "done":
      return (
        <Done
          tabId={tabId}
          run={run}
          filter={filter}
          chips={chips}
          goToError={goToError}
          logged={logged}
        />
      )
  }
}

// Shows the plan of the tab, or undefined when it has none.
function planOf(tabId: string, run: TabRun): (() => void) | undefined {
  const { plan } = run
  if (!plan) return undefined
  return () => showPlan(tabId, plan.measured ? "measured" : "estimate")
}

function ResultHeader({
  hint,
  noticeCount,
  view,
  onView,
  onPlan,
  children,
}: {
  // At the right end of the line.
  children?: ReactNode
  hint: string
  noticeCount: number
  view: "rows" | "messages"
  onView: (view: "rows" | "messages") => void
  // Set when there is a plan to switch to.
  onPlan?: () => void
}) {
  return (
    <div className="flex flex-none items-center gap-3 px-4 py-2">
      {(noticeCount > 0 || onPlan) && (
        <ResultTabs
          tabs={[
            {
              label: text.tabRows,
              on: view === "rows",
              onSelect: () => onView("rows"),
            },
            ...(onPlan
              ? [{ label: text.plan.tab, on: false, onSelect: onPlan }]
              : []),
            ...(noticeCount > 0
              ? [
                  {
                    label: text.tabMessages(noticeCount),
                    on: view === "messages",
                    onSelect: () => onView("messages"),
                  },
                ]
              : []),
          ]}
        />
      )}
      <span className="text-xs text-ps-muted">{hint}</span>
      {children}
    </div>
  )
}

// The results, with the bar of the changes staged on them and their review.
function StagedArea({
  tabId,
  setId,
  children,
}: {
  tabId: string
  setId: string
  children: ReactNode
}) {
  // Cmd/Ctrl+S reviews what is staged while the focus is in the results. It
  // saves the query otherwise (see the app's shortcuts).
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return
    // Not from a dialog or a menu, which only React puts in here.
    if (!e.currentTarget.contains(e.target as Node)) return
    if (e.key.toLowerCase() !== "s" || e.repeat) return
    if (!useStagedStore.getState().sets[setId]) return
    e.preventDefault()
    void openReview(tabId, setId)
  }
  return (
    <>
      <div className="contents" onKeyDown={onKeyDown}>
        {children}
        <StagedBar tabId={tabId} setId={setId} />
      </div>
      <ReviewDialog tabId={tabId} />
    </>
  )
}

// A result set: its rows, then what is under them (Load more, banners).
function SetView({
  tabId,
  run,
  set,
  mark,
  filter,
}: {
  tabId: string
  run: TabRun
  set: ResultSet
  mark: (row: number, column: number) => Mark | undefined
  filter?: RowFilter
}) {
  const size = run.pageSize
  const index = run.pageIndex[set.id] ?? 0
  const start = index * size
  const end = Math.min(start + size, set.rowCount)
  const page = run.pages[set.id]
  const sort = run.sort[set.id]
  const copyRows = useCopyRows(tabId, set)
  // The first rows came with the run; a page beyond them, or of sorted rows, was
  // asked for.
  const local = !sort && end <= set.rows.length
  const rows = local
    ? set.rows.slice(start, end)
    : page?.start === start
      ? page.rows
      : []
  const rowIds = local
    ? rows.map((_, i) => start + i)
    : page?.start === start
      ? page.rowIds
      : []
  const editing = useEditing(tabId, set, rowIds)
  return (
    <StagedArea tabId={tabId} setId={set.id}>
      <RowsTable
        set={set}
        editing={editing}
        rows={rows}
        firstRow={start}
        sort={sort}
        mark={mark}
        filter={filter}
        selection={run.selection[set.id]}
        reveal={run.reveal[set.id]}
        onSelect={(rows) => select(tabId, set.id, rows)}
        onGoTo={(row) => {
          const to = Math.floor(row / size)
          if (to !== index) void showPage(tabId, set, to)
        }}
        onCopy={(format, spans) => void copyRows(format, spans)}
        onSort={(column) => {
          // Not for the click that takes the sort away.
          if (sort?.column !== column || !sort.desc) showSortNotice()
          void toggleSort(tabId, set, column, rows, rowIds)
        }}
      />
      <RowsFooter
        set={set}
        page={local ? undefined : page}
        index={index}
        size={size}
        disabled={run.phase === "running"}
        onPage={(i) => void showPage(tabId, set, i)}
        onSize={(n) => setPageSize(tabId, n)}
      />
    </StagedArea>
  )
}

function Done({
  tabId,
  run,
  filter,
  chips,
  goToError,
  logged,
}: {
  tabId: string
  run: TabRun
  filter?: RowFilter
  // The conditions of the query, above what it gave.
  chips: ReactNode
  goToError?: GoToError
  // The statements are already listed above.
  logged: boolean
}) {
  const [view, setView] = useState<"rows" | "messages">("rows")
  const result = run.result
  const statements = result?.statements ?? []
  const failed = statements.find((s) => s.error)
  const notices = collectNotices(statements)
  const showMessages = view === "messages" && notices.length > 0
  // The rows on screen: of the one statement, or of the last one that has any.
  const lastSet = [...statements].reverse().find((s) => s.set)?.set
  const shownSet = showMessages
    ? undefined
    : statements.length === 1
      ? statements[0].set
      : failed
        ? undefined
        : lastSet
  const find = useFind(tabId, shownSet)
  const selected = selectedCount(shownSet && run.selection[shownSet.id])
  const selectedHint = selected > 0 ? ` · ${text.rowsSelected(selected)}` : ""
  const hasRows = !!shownSet && shownSet.rowCount > 0
  const tools = shownSet && (
    <>
      {hasRows && <FindBar find={find} />}
      {/* A table without rows needs it the most. */}
      <AddRowButton
        tabId={tabId}
        set={shownSet}
        disabled={run.phase === "running"}
        alone={!hasRows}
      />
      {hasRows && (
        <>
          <CopyResultMenu tabId={tabId} set={shownSet} />
          <ExportButton key={shownSet.id} tabId={tabId} set={shownSet} />
        </>
      )}
    </>
  )
  if (!result) return null
  const onPlan = planOf(tabId, run)
  // The list above already says what was done: nothing to add under it.
  if (logged && notices.length === 0 && !failed && !shownSet && !onPlan)
    return null

  // One statement: its rows, its summary, or its error.
  if (statements.length === 1) {
    const [only] = statements
    if (only.error && notices.length === 0 && !onPlan) {
      return (
        <>
          {chips}
          <ErrorCard
            error={only.error}
            sql={run.sql}
            before={run.sqlBefore}
            goTo={goToError}
          />
        </>
      )
    }
    const set = only.set
    const hint = only.error
      ? ""
      : set
        ? text.rowCount(set.rowCount, only.durationMs)
        : `${statementSummary(only)} · ${Math.round(only.durationMs)} ms`
    return (
      <>
        <ResultHeader
          hint={hint + selectedHint}
          noticeCount={notices.length}
          view={view}
          onView={setView}
          onPlan={onPlan}
        >
          {tools}
        </ResultHeader>
        {chips}
        {showMessages ? (
          <NoticesTable notices={notices} />
        ) : only.error ? (
          <ErrorCard
            error={only.error}
            sql={run.sql}
            before={run.sqlBefore}
            goTo={goToError}
          />
        ) : set ? (
          <SetView
            tabId={tabId}
            run={run}
            set={set}
            mark={find.mark}
            filter={filter}
          />
        ) : null}
      </>
    )
  }

  // Several statements: one row each, and the rows of the last one that has any.
  return (
    <>
      <ResultHeader
        hint={
          (failed
            ? text.multiFailHint(
                statements.length - 1,
                statements.length + result.skipped,
                result.durationMs,
              )
            : text.multiHint(statements.length, result.durationMs)) +
          selectedHint
        }
        noticeCount={notices.length}
        view={view}
        onView={setView}
        onPlan={onPlan}
      >
        {tools}
      </ResultHeader>
      {showMessages ? (
        <NoticesTable notices={notices} />
      ) : (
        <>
          {!logged && (
            <StatementList rows={statementRows(statements, run.sql)} />
          )}
          {failed?.error && (
            <>
              <div
                role="alert"
                className="fr-in m-4 flex flex-col gap-1 rounded-lg border border-ps-err px-4 py-3"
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
              <ErrorCard
                error={failed.error}
                sql={run.sql}
                before={run.sqlBefore}
                goTo={goToError}
              />
            </>
          )}
          {!failed && lastSet && (
            <SetView tabId={tabId} run={run} set={lastSet} mark={find.mark} />
          )}
        </>
      )}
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
      className="fr-in m-4 flex flex-col gap-2 rounded-lg border border-ps-line p-4"
    >
      <span className="font-medium">
        {failed
          ? text.cancelledAfter(Math.round(failed.durationMs / 1000))
          : text.cancelledUnsent}
      </span>
      <span className="text-ps-text2">
        {failed
          ? text.cancelledBody(failed.index, run.txStatus !== "idle")
          : text.cancelledUnsentBody}
      </span>
      <span className="flex gap-2">
        <Button type="button" onClick={onRunAgain}>
          {text.runAgain}
        </Button>
      </span>
    </div>
  )
}
