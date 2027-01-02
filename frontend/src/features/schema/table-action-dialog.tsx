import { useEffect, useRef, useState } from "react"
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import {
  query,
  tableActions,
  toAppError,
  type AppError,
  type Connection,
  type Relation,
  type TableAction,
} from "@/api"
import { connectionKey } from "@/features/connections/connection-key"
import { queryKeys } from "@/shared/lib/query-keys"
import { strings } from "@/shared/strings"
import { toastInfo, toastSuccess } from "@/shared/toast"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { refreshSnapshot } from "./refresh"

const text = strings.tableActions

export interface ActionTarget {
  action: TableAction["action"]
  connection: Connection
  // "" is the connection's own, whose name is in databaseName.
  database: string
  databaseName: string
  schema: string
  relation: Relation
}

// What is lost, in words.
function effects({ action, relation, schema }: ActionTarget): string[] {
  const partition = relation.parent
    ? [
        text.partitionOf(
          `${relation.parentSchema || schema}.${relation.parent}`,
        ),
      ]
    : []
  switch (action) {
    case "rename":
      return [text.renameEffect]
    case "refresh":
      return [text.refreshEffect]
    case "empty":
      return [
        text.emptyEffect(relation.rows ?? null),
        ...(relation.kind === "partitioned" ? [text.emptyPartitions] : []),
        ...partition,
      ]
    case "drop":
      return [text.dropEffect[relation.kind], ...partition]
  }
}

// Asks before an action on a table or view, runs it, and says what came of it.
// The names and the SQL are all there, as what it takes away is gone for good.
// When other objects depend on the table, PostgreSQL refuses: a second step shows
// them, and only a third one, asked for, runs it with CASCADE.
export function TableActionDialog({
  target,
  open,
  onClose,
  onDone,
  onCloseAutoFocus,
}: {
  target: ActionTarget
  open: boolean
  onClose: () => void
  // The tree has been read again. `renamed` is the new name.
  onDone: (renamed?: string) => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const { action, connection, database, relation, schema } = target
  const { name } = relation
  const kind = text.kinds[relation.kind]
  const key = connectionKey(connection)
  const losing = action === "drop" || action === "empty" ? action : null

  const client = useQueryClient()
  const [newName, setNewName] = useState(name)
  const [typed, setTyped] = useState("")
  // What stands in the way, and whether the user wants CASCADE.
  const [blocked, setBlocked] = useState<{
    dependents: string[]
    message: string
  } | null>(null)
  const [cascade, setCascade] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [runId, setRunId] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)
  // The settings of the connection can have changed since the list was read.
  const [nowProduction, setNowProduction] = useState(false)
  const production = connection.production || nowProduction
  const running = runId !== null

  const spec: TableAction = {
    connectionUuid: key,
    database,
    action,
    oid: relation.oid,
    kind: relation.kind,
    schema,
    name,
    newName: action === "rename" ? newName : "",
    dependents: cascade ? (blocked?.dependents ?? []) : [],
    confirmed: production,
  }
  const sql = useQuery({
    queryKey: queryKeys.tableAction(spec),
    queryFn: () => tableActions.sql(spec),
    // So that nothing jumps while a name is typed.
    placeholderData: keepPreviousData,
    gcTime: 0,
    meta: { silent: true },
  })

  const cancelButton = useRef<HTMLButtonElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const step = blocked === null ? "ask" : cascade ? "cascade" : "blocked"
  // Each step starts on the button that changes nothing. So does the wait, whose
  // other buttons are off.
  useEffect(() => {
    if (step !== "ask" || running) cancelButton.current?.focus()
  }, [step, running])

  const ready =
    !running &&
    sql.isSuccess &&
    !sql.isPlaceholderData &&
    (!losing || typed === name) &&
    // Trying again cannot help: it is another object now.
    error?.code !== "CONFLICT"

  const run = async () => {
    if (!ready) return
    const id = query.newRunId()
    setRunId(id)
    setError(null)
    try {
      const result = await tableActions.run(id, spec)
      if (!result.done) {
        setBlocked(result)
        setCascade(false)
        setTyped("")
        return
      }
      toastSuccess(text.done[action](name, newName))
      await refreshSnapshot(client, key, database)
      onDone(action === "rename" ? newName : undefined)
      onClose()
    } catch (e) {
      const failed = toAppError(e)
      if (failed.code === "CANCELLED") {
        toastInfo(text.cancelled)
        onClose()
        return
      }
      setError(failed)
      if (failed.code === "CONFIRM_PRODUCTION") {
        setNowProduction(true)
        // It was typed for what was not known to be production.
        setTyped("")
        void client.invalidateQueries({ queryKey: queryKeys.connections })
      }
      // The tree shows what is no longer so, or may not be.
      if (failed.code === "CONFLICT" || failed.code === "CONN_REFUSED")
        void refreshSnapshot(client, key, database)
    } finally {
      setRunId(null)
      setCancelling(false)
    }
  }

  // While it runs, leaving asks the server to stop. The answer closes the dialog.
  const leave = () => {
    if (!runId) return onClose()
    setCancelling(true)
    tableActions.cancel(runId).catch(() => {
      // It ended meanwhile, and its answer is on its way.
      setCancelling(false)
    })
  }

  const title =
    losing && step === "blocked"
      ? text.blockedTitle[losing](name)
      : losing && step === "cascade"
        ? text.cascadeTitle[losing](name, blocked?.dependents.length ?? 0)
        : text.title[action](kind, name)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) leave()
      }}
    >
      <DialogContent
        role="alertdialog"
        className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-[480px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (action === "rename") {
            nameField.current?.focus()
            nameField.current?.select()
          } else cancelButton.current?.focus()
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            if (step === "blocked") setCascade(true)
            else void run()
          }}
        >
          <DialogHeader className="min-w-0">
            <DialogTitle className="break-words">{title}</DialogTitle>
            <DialogDescription asChild>
              <div className="grid gap-3">
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-left [&_dd]:break-words [&_dd]:text-ps-text">
                  <dt>{text.schema}</dt>
                  <dd className="font-mono">{schema}</dd>
                  <dt>{text.name}</dt>
                  <dd className="font-mono">{name}</dd>
                  <dt>{text.database}</dt>
                  <dd>{target.databaseName}</dd>
                  <dt>{text.connection}</dt>
                  <dd>
                    {connection.name}
                    {production && (
                      <span className="ml-2 rounded-full border border-ps-err px-2 text-xs text-ps-err">
                        {text.production}
                      </span>
                    )}
                  </dd>
                </dl>
                {step === "blocked" ? (
                  <p className="break-words">
                    {text.says(blocked?.message ?? "")} {text.nothingYet}
                  </p>
                ) : (
                  <p className="break-words">
                    {effects(target).join(" ")}{" "}
                    {losing && <strong>{text.noUndo}</strong>}
                  </p>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>

          {losing && blocked && (
            <div className="grid min-w-0 gap-1.5 text-sm">
              <h3
                id="table-action-dependents"
                className={cascade ? "text-ps-warn" : "text-ps-text2"}
              >
                {(cascade ? text.cascade : text.dependents)[losing]}
              </h3>
              <ul
                aria-labelledby="table-action-dependents"
                // It scrolls, and has nothing in it to focus.
                tabIndex={0}
                className="max-h-40 space-y-1.5 overflow-auto rounded-lg border border-ps-line bg-ps-bg px-4 py-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ps-link"
              >
                {blocked.dependents.map((line, i) => (
                  <li key={i} className="break-words">
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {action === "rename" && (
            <label className="grid gap-1.5 text-sm">
              {text.newName}
              <Input
                ref={nameField}
                value={newName}
                disabled={running}
                aria-invalid={sql.isError && newName !== name}
                className="font-mono"
                onChange={(e) => {
                  setNewName(e.target.value)
                  setError(null)
                }}
              />
            </label>
          )}

          {step !== "blocked" &&
            (sql.error ? (
              <p role="status" className="text-sm text-ps-text2">
                {toAppError(sql.error).message}
              </p>
            ) : (
              <pre
                data-native-menu
                className="max-h-40 min-h-11 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-ps-line bg-ps-bg px-4 py-3 font-mono text-sm text-ps-text"
              >
                {sql.data}
              </pre>
            ))}

          {losing && step !== "blocked" && (
            <label className="grid gap-1.5 text-sm">
              <span className="break-words">{text.typeName(name)}</span>
              <Input
                value={typed}
                disabled={running}
                autoComplete="off"
                className="font-mono"
                onChange={(e) => setTyped(e.target.value)}
              />
            </label>
          )}

          {error && (
            <div role="alert" className="break-words text-sm text-ps-err">
              <p>{error.message}</p>
              {error.detail && error.code !== "CONFIRM_PRODUCTION" && (
                <p className="whitespace-pre-wrap text-xs text-ps-text2">
                  {error.detail}
                </p>
              )}
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              ref={cancelButton}
              type="button"
              variant="outline"
              disabled={cancelling}
              onClick={leave}
            >
              {cancelling ? text.cancelling : text.cancel}
            </Button>
            {step === "blocked" ? (
              <Button type="submit" variant="outline">
                {text.useCascade}
              </Button>
            ) : (
              <Button
                type="submit"
                variant={losing ? "destructive" : "default"}
                disabled={!ready}
              >
                {running
                  ? text.running[action]
                  : losing && cascade
                    ? text.confirmCascade[losing]
                    : text.confirm[action](kind)}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
