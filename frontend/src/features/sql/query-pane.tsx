import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlignLeft, CircleStop, ListTree, Play } from "lucide-react"
import CodeMirror, { type EditorView } from "@uiw/react-codemirror"
import { startCompletion } from "@codemirror/autocomplete"
import { linter } from "@codemirror/lint"
import { Prec } from "@codemirror/state"
import { keymap } from "@codemirror/view"
import { useShallow } from "zustand/react/shallow"
import type { model } from "@/api"
import { useRegisterCommands } from "@/app/commands/use-register-commands"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnections } from "@/features/connections/queries"
import { queryTextOf, useTabsStore } from "@/features/sql/tabs-store"
import { useTheme } from "@/features/settings/theme-store"
import { isMac } from "@/shared/lib/platform"
import { cn } from "@/shared/lib/utils"
import {
  toastError,
  toastFailure,
  toastInfo,
  toastSuccess,
} from "@/shared/toast"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Kbd } from "@/shared/ui/kbd"
import { editorTheme } from "./editor-theme"
import { errorMark, goToMark, useErrorMark } from "./error-mark"
import { rowFilter } from "./filter-rows"
import { formatSql } from "./format-sql"
import { GuardDialog } from "./guard-dialog"
import { LostBanner } from "./lost-banner"
import {
  beginTx,
  cancelTab,
  endTx,
  explainTab,
  reconnect,
  runTab,
} from "./run-controller"
import { cancelKey, ResultView, useSlow } from "./results/result-view"
import { currentStatement, type Part } from "./script-part"
import { useSessionStore, useTabRun } from "./session-store"
import { useSqlLanguage } from "./use-sql-language"

const text = strings.sql
// Marks come from the server's errors, not from a linter; this keeps them across
// the editor's reconfigurations.
const marks = linter(null)

const runKey = isMac ? text.runKeyMac : text.runKeyOther
const runAllKey = isMac ? text.runAllKeyMac : text.runAllKeyOther

// How long ago, as short as the badge needs.
function age(since: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

// The label of an open transaction, with an age that moves on.
function TxLabel({
  statements,
  startedAt,
}: {
  statements: number
  startedAt: number
}) {
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [])
  return <>{text.txOpen(statements, startedAt ? age(startedAt) : "")}</>
}

// The transaction of the tab's session: Begin while there is none, then Commit
// and Rollback.
function TxBar({
  status,
  action,
  statements,
  startedAt,
  error,
  busy,
  canBegin,
  onBegin,
  onEnd,
}: {
  status: "idle" | "in_transaction" | "failed"
  action: "begin" | "commit" | "rollback" | null
  statements: number
  startedAt: number
  error: string | null
  busy: boolean
  // False without a connection to begin on.
  canBegin: boolean
  onBegin: () => void
  onEnd: (action: "commit" | "rollback") => void
}) {
  // A failed COMMIT leaves no transaction, and its reason must still be read.
  const reason = error && (
    <span role="alert" className="text-xs text-ps-err">
      {error}
    </span>
  )
  if (status === "idle") {
    return (
      <>
        {reason}
        <span className="text-xs text-ps-muted">{text.autoCommit}</span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy || !canBegin}
          onClick={onBegin}
        >
          {text.begin}
        </Button>
      </>
    )
  }
  const failed = status === "failed"
  return (
    <>
      {reason}
      <span
        role={failed ? "alert" : "status"}
        title={failed ? text.txHint : undefined}
        className={cn(
          "inline-flex h-6 items-center rounded-full border px-2 text-xs",
          failed ? "border-ps-err text-ps-err" : "border-ps-warn text-ps-warn",
        )}
      >
        {failed ? (
          text.txFailed
        ) : (
          <TxLabel statements={statements} startedAt={startedAt} />
        )}
      </span>
      {/* A failed transaction can only be rolled back. */}
      <Button
        type="button"
        size="sm"
        disabled={failed || busy}
        onClick={() => onEnd("commit")}
      >
        {action === "commit" ? text.committing : text.commit}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => onEnd("rollback")}
      >
        {action === "rollback" ? text.rollingBack : text.rollback}
      </Button>
    </>
  )
}

// The buttons that need some SQL in the editor. They are apart from the pane so
// that it is not drawn again when the text becomes empty, or stops being so.
function TextButtons({
  tabId,
  canExplain,
  onExplain,
  onFormat,
}: {
  tabId: string
  canExplain: boolean
  onExplain: () => void
  onFormat: () => void
}) {
  const empty = useTabsStore((s) => queryTextOf(s, tabId).trim() === "")
  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={!canExplain || empty}
        title={text.plan.explainHint}
        onClick={onExplain}
      >
        {text.plan.explain}
      </Button>
      <Button
        type="button"
        variant="ghost"
        disabled={empty}
        title={text.formatHint}
        onClick={onFormat}
      >
        {text.format}
      </Button>
    </>
  )
}

// A query tab: the editor, Run and Cancel, and the result of the last run. The
// SQL goes to the tab's own session (see run-controller.ts).
//
// The text is in the tabs store only. The pane must not subscribe to it: a key
// typed would draw all the rows of the result again.
export function QueryPane({
  tabId,
  selectedConnection,
}: {
  readonly tabId: string
  readonly selectedConnection?: model.Connection
}) {
  // Read once: the editor owns its text from then on, and reports it.
  const [initial] = useState(() => queryTextOf(useTabsStore.getState(), tabId))
  const keepText = useCallback(
    (queryText: string) =>
      useTabsStore.getState().updateQueryTab(tabId, { queryText }),
    [tabId],
  )
  // The database the tab runs on; it does not change after the tab is opened.
  const database = useTabsStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    return tab?.kind === "query" ? tab.database : ""
  })
  const savedConnection = useTabsStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    return tab?.kind === "query" ? tab.connectionId : undefined
  })
  const connectionGone = useTabsStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    return tab?.kind === "query" && !!tab.connectionGone
  })
  // A tab that was just opened gets the focus; switching tabs does not.
  const [autoFocus] = useState(
    () => useTabsStore.getState().focusTabId === tabId,
  )
  useEffect(() => {
    if (autoFocus) useTabsStore.getState().clearFocusRequest()
  }, [autoFocus])

  const { theme } = useTheme()
  const run = useTabRun(tabId)
  const { data: connections } = useConnections()
  const running = run.phase === "running"
  const slow = useSlow(running)

  // The tab runs on the connection it opened its session on, or else on the one
  // it belongs to (restored SQL must not run against another server); a new tab
  // uses the one selected now.
  const own = connections?.some((c) => connectionKey(c) === savedConnection)
    ? savedConnection
    : undefined
  const connectionUUID =
    run.connectionKey ??
    own ??
    (selectedConnection ? connectionKey(selectedConnection) : null)
  // The database of a connection that is gone means nothing on another one.
  const runDatabase =
    savedConnection && !own && !run.connectionKey ? "" : database

  const language = useSqlLanguage(connectionUUID, runDatabase)

  // The editor's keys call these, and they must see the latest values.
  const latest = useRef({ connectionUUID, running, runDatabase })
  latest.current = { connectionUUID, running, runDatabase }
  const editor = useRef<EditorView | null>(null)
  const [view, setView] = useState<EditorView | null>(null)
  // It changes when the run does, or when the text is no longer what was run.
  const mark = useTabsStore(
    useShallow((s) => errorMark(queryTextOf(s, tabId), run)),
  )
  useErrorMark(view, mark)

  // Runs the selection when there is one. Without, "current" is the statement at
  // the cursor and "all" the whole text. A Part is a run repeated.
  const start = useCallback(
    async (what: "current" | "all" | Part, confirmed = false) => {
      const { connectionUUID: uuid } = latest.current
      if (!uuid || latest.current.running) return
      const text = queryTextOf(useTabsStore.getState(), tabId)

      let part: Part | null = { sql: text, before: "" }
      const selection = editor.current?.state.selection.main
      if (typeof what !== "string") {
        part = what
      } else if (selection && !selection.empty) {
        part = {
          sql: text.slice(selection.from, selection.to),
          before: text.slice(0, selection.from),
        }
      } else if (what === "current") {
        try {
          part = await currentStatement(text, selection?.head ?? 0)
        } catch (e) {
          toastError(e)
          return
        }
      }
      if (!part) return

      void runTab(
        tabId,
        uuid,
        part.sql,
        confirmed,
        latest.current.runDatabase,
        part.before,
      )
    },
    [tabId],
  )
  // Asks for the plan of the selection, or of the statement at the cursor. A
  // Part is one explained before.
  const explain = useCallback(
    async (
      what: Part | null,
      options: { analyze?: boolean; confirmed?: boolean } = {},
    ) => {
      const { connectionUUID: uuid } = latest.current
      if (!uuid || latest.current.running) return
      const text = queryTextOf(useTabsStore.getState(), tabId)

      let part = what
      const selection = editor.current?.state.selection.main
      if (!part && selection && !selection.empty) {
        part = {
          sql: text.slice(selection.from, selection.to),
          before: text.slice(0, selection.from),
        }
      }
      try {
        part ??= await currentStatement(text, selection?.head ?? 0)
      } catch (e) {
        toastError(e)
        return
      }
      if (!part) return
      void explainTab(tabId, uuid, part, {
        ...options,
        database: latest.current.runDatabase,
      })
    },
    [tabId],
  )

  // Formats the selection, or the whole text, as one change that undo reverts.
  const format = useCallback(async () => {
    const view = editor.current
    if (!view) return
    const { doc, selection } = view.state
    const { from, to } = selection.main.empty
      ? { from: 0, to: doc.length }
      : selection.main
    const before = doc.sliceString(from, to)

    let after: string
    try {
      after = await formatSql(before)
    } catch {
      toastFailure(text.formatFailed)
      return
    }
    // Typed in while the formatter was loading: leave it alone.
    if (view.state.doc !== doc) return
    if (after === before) {
      toastInfo(text.alreadyFormatted)
      return
    }
    view.dispatch({
      changes: { from, to, insert: after },
      userEvent: "input.format",
    })
    view.focus()
    toastSuccess(text.formatted)
  }, [])

  const cancel = useCallback(() => void cancelTab(tabId), [tabId])

  // Only the open tab is mounted, so the command is always about it.
  useRegisterCommands(
    useMemo(
      () => [
        // The window listener below has their keys.
        {
          id: "sql.run",
          group: "tabs" as const,
          title: strings.commands.runQuery.title,
          keywords: strings.commands.runQuery.keywords,
          icon: Play,
          shortcutHint: { key: "enter" },
          run: () => void start("current"),
        },
        {
          id: "sql.runAll",
          group: "tabs" as const,
          title: strings.commands.runAll.title,
          keywords: strings.commands.runAll.keywords,
          icon: Play,
          shortcutHint: { key: "enter", shift: true },
          run: () => void start("all"),
        },
        {
          id: "sql.cancel",
          group: "tabs" as const,
          title: strings.commands.cancelQuery.title,
          keywords: strings.commands.cancelQuery.keywords,
          icon: CircleStop,
          shortcutHint: { key: "." },
          enabled: () => latest.current.running,
          run: cancel,
        },
        {
          id: "sql.format",
          group: "tabs" as const,
          title: strings.commands.formatQuery.title,
          keywords: strings.commands.formatQuery.keywords,
          icon: AlignLeft,
          run: () => void format(),
        },
        {
          id: "sql.explain",
          group: "tabs" as const,
          title: strings.commands.explainQuery.title,
          keywords: strings.commands.explainQuery.keywords,
          icon: ListTree,
          run: () => void explain(null),
        },
      ],
      [start, cancel, format, explain],
    ),
  )

  // The same keys when the focus is not in the editor.
  // The editor handles its own and marks the event, so nothing runs twice. Only
  // the open tab is mounted, so only its pane answers.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (!e.metaKey && !e.ctrlKey) return
      // Held down: taken all the same, or the menu bar of macOS would run it.
      if (e.repeat) {
        if (e.key === "Enter" || e.key === ".") e.preventDefault()
        return
      }
      if (
        document.querySelector(
          "[role=dialog][data-state=open], [role=alertdialog][data-state=open]",
        )
      )
        return
      if (e.key === "Enter" && !e.altKey) {
        e.preventDefault()
        void start(e.shiftKey ? "all" : "current")
      } else if (e.key === ".") {
        e.preventDefault()
        cancel()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [start, cancel])

  const editorKeys = useRef(
    Prec.highest(
      keymap.of([
        {
          key: "Mod-Enter",
          run: () => {
            void start("current")
            return true
          },
        },
        {
          key: "Shift-Mod-Enter",
          run: () => {
            void start("all")
            return true
          },
        },
        {
          key: "Shift-Alt-f",
          run: () => {
            void format()
            return true
          },
        },
        {
          key: "Mod-.",
          run: () => {
            cancel()
            return true
          },
        },
        { key: "Alt-Escape", run: startCompletion },
      ]),
    ),
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div aria-label={text.editorLabel} className="flex-none">
        <CodeMirror
          value={initial}
          autoFocus={autoFocus}
          height="200px"
          placeholder={text.editorPlaceholder}
          extensions={[language, marks, editorKeys.current]}
          onCreateEditor={(created) => {
            editor.current = created
            setView(created)
          }}
          onChange={keepText}
          theme={editorTheme[theme === "dark" ? "dark" : "light"]}
          basicSetup={{ autocompletion: true, lintKeymap: true }}
        />
      </div>

      <LostBanner
        run={run}
        connectionName={
          connections?.find((c) => connectionKey(c) === run.lost?.connectionKey)
            ?.name ?? null
        }
        onReconnect={() => void reconnect(tabId)}
      />

      <div className="flex flex-none items-center gap-2 border-y border-ps-line px-4 py-2">
        {slow ? (
          <Button type="button" variant="outline" onClick={cancel}>
            {text.cancel}
            <Kbd>{cancelKey}</Kbd>
          </Button>
        ) : (
          <Button
            type="button"
            disabled={connectionUUID === null}
            title={text.runAllHint(runAllKey)}
            onClick={() => void start("current")}
          >
            {text.run}
            <Kbd className="border-current text-current">{runKey}</Kbd>
          </Button>
        )}
        <TextButtons
          tabId={tabId}
          canExplain={connectionUUID !== null && !slow}
          onExplain={() => void explain(null)}
          onFormat={() => void format()}
        />
        {!connectionUUID && (
          <span className="text-xs text-ps-muted">{text.noConnection}</span>
        )}
        {connectionGone && !run.connectionKey && connectionUUID && (
          <span className="text-xs text-ps-warn">{text.connectionGone}</span>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          <TxBar
            status={run.txStatus}
            action={run.txAction}
            statements={run.txStatements}
            startedAt={run.txStartedAt}
            canBegin={connectionUUID !== null}
            onBegin={() => {
              if (connectionUUID) {
                void beginTx(tabId, connectionUUID, runDatabase)
              }
            }}
            error={run.txError}
            busy={running || run.txAction !== null}
            onEnd={(action) => void endTx(tabId, action, runDatabase)}
          />
        </div>
      </div>

      <div
        aria-hidden="true"
        className={cn("ps-prog h-0.5 flex-none", !slow && "invisible")}
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        <ResultView
          tabId={tabId}
          run={run}
          filter={rowFilter(tabId, view, runDatabase)}
          goToError={
            view && mark
              ? { line: mark.line, go: () => goToMark(view, mark) }
              : undefined
          }
          onRunAgain={() => void start({ sql: run.sql, before: run.sqlBefore })}
          onAnalyze={() => {
            if (run.plan) void explain(run.plan, { analyze: true })
          }}
        />
      </div>

      <GuardDialog
        detail={run.needsConfirm?.detail ?? null}
        production={run.needsConfirm?.production ?? false}
        analyze={run.needsConfirm?.analyze ?? false}
        onCancel={() =>
          useSessionStore.getState().patch(tabId, { needsConfirm: null })
        }
        onRun={() => {
          const { needsConfirm } = run
          if (needsConfirm?.analyze) {
            void explain(needsConfirm, { analyze: true, confirmed: true })
          } else if (needsConfirm) void start(needsConfirm, true)
        }}
      />
    </div>
  )
}
