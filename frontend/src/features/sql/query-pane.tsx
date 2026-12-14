import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlignLeft, ChevronDown } from "lucide-react"
import CodeMirror, { type EditorView } from "@uiw/react-codemirror"
import { startCompletion } from "@codemirror/autocomplete"
import { linter } from "@codemirror/lint"
import { Prec } from "@codemirror/state"
import { keymap } from "@codemirror/view"
import type { model } from "@/api"
import { useRegisterCommands } from "@/app/commands/use-register-commands"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnections } from "@/features/connections/queries"
import { useTabsStore } from "@/features/sql/tabs-store"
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
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { Kbd } from "@/shared/ui/kbd"
import { errorMark, goToMark, useErrorMark } from "./error-mark"
import { formatSql } from "./format-sql"
import { GuardDialog } from "./guard-dialog"
import { LostBanner } from "./lost-banner"
import {
  beginTx,
  cancelTab,
  endTx,
  reconnect,
  runTab,
  type TxOptions,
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

// Begin with an isolation level, or read only.
function BeginMenu({
  disabled,
  readOnly,
  onReadOnly,
  onBegin,
}: {
  disabled: boolean
  readOnly: boolean
  onReadOnly: (readOnly: boolean) => void
  onBegin: (options: TxOptions) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="-ml-2 px-1.5"
          aria-label={text.beginOptions}
          disabled={disabled}
        >
          <ChevronDown className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuCheckboxItem
          checked={readOnly}
          onCheckedChange={onReadOnly}
          // Stays open: a level may be chosen too.
          onSelect={(e) => e.preventDefault()}
        >
          {text.readOnly}
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {BEGIN_LEVELS.map(({ label, level }) => (
          <DropdownMenuItem
            key={label}
            onSelect={() => onBegin({ level, readOnly })}
          >
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const BEGIN_LEVELS: { label: string; level: TxOptions["level"] }[] = [
  { label: text.levels.readCommitted, level: undefined },
  { label: text.levels.repeatableRead, level: "REPEATABLE READ" },
  { label: text.levels.serializable, level: "SERIALIZABLE" },
]

// The transaction of the tab's session: Begin while there is none, then Commit
// and Rollback.
function TxBar({
  status,
  action,
  statements,
  startedAt,
  mode,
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
  mode: string
  error: string | null
  busy: boolean
  // False without a connection to begin on.
  canBegin: boolean
  onBegin: (options?: TxOptions) => void
  onEnd: (action: "commit" | "rollback") => void
}) {
  // Kept from one transaction of this tab to the next.
  const [readOnly, setReadOnly] = useState(false)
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
          onClick={() => onBegin({ readOnly })}
        >
          {readOnly ? text.beginReadOnly : text.begin}
        </Button>
        <BeginMenu
          disabled={busy || !canBegin}
          readOnly={readOnly}
          onReadOnly={setReadOnly}
          onBegin={onBegin}
        />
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
      {mode && <span className="text-xs text-ps-muted">{mode}</span>}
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

// A query tab: the editor, Run and Cancel, and the result of the last run. The
// SQL goes to the tab's own session (see run-controller.ts).
export function QueryPane({
  tabId,
  selectedConnection,
}: {
  readonly tabId: string
  readonly selectedConnection?: model.Connection
}) {
  const updateQueryTab = useTabsStore((s) => s.updateQueryTab)
  // Read once: the editor owns its text from then on.
  const [initial] = useState(() => {
    const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId)
    return tab?.kind === "query" ? tab.queryText : ""
  })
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

  const [queryText, setQueryText] = useState(initial)
  useEffect(() => {
    updateQueryTab(tabId, { queryText })
  }, [tabId, queryText, updateQueryTab])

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
  const latest = useRef({ queryText, connectionUUID, running, runDatabase })
  latest.current = { queryText, connectionUUID, running, runDatabase }
  const editor = useRef<EditorView | null>(null)
  const [view, setView] = useState<EditorView | null>(null)
  const mark = errorMark(queryText, run)
  useErrorMark(view, mark)

  // Runs the selection when there is one. Without, "current" is the statement at
  // the cursor and "all" the whole text. A Part is a run repeated.
  const start = useCallback(
    async (what: "current" | "all" | Part, confirmed = false) => {
      const { queryText: text, connectionUUID: uuid } = latest.current
      if (!uuid || latest.current.running) return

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

  // Only the open tab is mounted, so the command is always about it.
  useRegisterCommands(
    useMemo(
      () => [
        {
          id: "sql.format",
          group: "tabs" as const,
          title: strings.commands.formatQuery.title,
          keywords: strings.commands.formatQuery.keywords,
          icon: AlignLeft,
          run: () => void format(),
        },
      ],
      [format],
    ),
  )

  const cancel = useCallback(() => void cancelTab(tabId), [tabId])

  // The same keys when the focus is not in the editor (on the Run button, say).
  // The editor handles its own and marks the event, so nothing runs twice. Only
  // the open tab is mounted, so only its pane answers.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return
      if (!e.metaKey && !e.ctrlKey) return
      if (
        document.querySelector(
          "[role=dialog][data-state=open], [role=alertdialog][data-state=open]",
        )
      )
        return
      if (e.key === "Enter") {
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
          value={queryText}
          autoFocus={autoFocus}
          height="200px"
          placeholder={text.editorPlaceholder}
          extensions={[language, marks, editorKeys.current]}
          onCreateEditor={(created) => {
            editor.current = created
            setView(created)
          }}
          onChange={setQueryText}
          theme={theme === "dark" ? "dark" : "light"}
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
        <Button
          type="button"
          variant="ghost"
          disabled={queryText.trim() === ""}
          onClick={() => void format()}
        >
          {text.format}
        </Button>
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
            mode={run.txMode}
            canBegin={connectionUUID !== null}
            onBegin={(options) => {
              if (connectionUUID) {
                void beginTx(tabId, connectionUUID, runDatabase, options)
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
          goToError={
            view && mark
              ? { line: mark.line, go: () => goToMark(view, mark) }
              : undefined
          }
          onRunAgain={() => void start({ sql: run.sql, before: run.sqlBefore })}
        />
      </div>

      <GuardDialog
        detail={run.needsConfirm?.detail ?? null}
        production={run.needsConfirm?.production ?? false}
        onCancel={() =>
          useSessionStore.getState().patch(tabId, { needsConfirm: null })
        }
        onRun={() => {
          if (run.needsConfirm) void start(run.needsConfirm, true)
        }}
      />
    </div>
  )
}
