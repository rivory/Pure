import { Activity, Copy, Pencil, PlugZap, Trash2 } from "lucide-react"
import { toAppError, type model } from "@/api"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { ConnectionEditDialog } from "./connection-edit-dialog"
import { useDuplicateConnection, useTestConnection } from "./queries"

const text = strings.connections.manage

const iconButton =
  "aspect-square rounded-lg p-2 text-ps-text2 transition-colors hover:bg-ps-raise hover:text-ps-text disabled:opacity-50"

// A connection in the list: a click selects it, and the buttons test,
// duplicate, edit and delete it. The result of a test stays in the row.
export function ConnectionRow({
  connection,
  last,
  onSelect,
  onDelete,
}: {
  connection: model.Connection
  last: boolean
  onSelect: () => void
  onDelete: () => void
}) {
  const test = useTestConnection()
  const duplicate = useDuplicateConnection()

  return (
    <div
      className={cn(
        "group w-full transition-colors hover:bg-ps-raise",
        !last && "border-b border-border",
      )}
    >
      <div className="flex items-center text-left">
        <button
          className="flex min-w-0 flex-grow cursor-pointer items-center p-4 focus-visible:-outline-offset-2"
          onClick={onSelect}
        >
          <div className="mr-4 flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground transition-colors group-hover:bg-ps-ok group-hover:text-ps-bg">
            <PlugZap className="size-4" />
          </div>
          <div className="min-w-0 flex-1 text-left">
            <div className="truncate font-medium">{connection.name}</div>
            <div className="truncate text-sm text-ps-text2">
              {connection.host}:{connection.port}
            </div>
          </div>
        </button>
        <div className="flex items-center pr-2">
          <button
            className={iconButton}
            disabled={test.isPending}
            onClick={() => test.mutate(connection)}
            aria-label={text.test(connection.name)}
          >
            <Activity className="h-4 w-4" />
          </button>
          <button
            className={iconButton}
            disabled={duplicate.isPending}
            onClick={() => duplicate.mutate(connection)}
            aria-label={text.duplicate(connection.name)}
          >
            <Copy className="h-4 w-4" />
          </button>
          <ConnectionEditDialog
            dialogTrigger={
              <button className={iconButton}>
                <Pencil className="h-4 w-4" />
              </button>
            }
            connection={connection}
          />
          <button
            className="aspect-square rounded-lg p-2 text-ps-text2 transition-colors hover:bg-ps-danger hover:text-ps-onerr"
            onClick={onDelete}
            aria-label={strings.connections.deleteConnection(connection.name)}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
      <TestResult test={test} />
    </div>
  )
}

function TestResult({ test }: { test: ReturnType<typeof useTestConnection> }) {
  // The region is always there, so that a screen reader announces its changes.
  return (
    <div role="status" className="px-4 text-sm break-words">
      {test.isPending && <p className="pb-3 text-ps-text2">{text.testing}</p>}
      {test.isSuccess && <p className="pb-3 text-ps-ok">{text.works}</p>}
      {test.isError && (
        <p className="pb-3 text-ps-err">{testError(test.error)}</p>
      )}
    </div>
  )
}

function testError(error: unknown): string {
  const app = toAppError(error)
  if (app.code === "PASSWORD_REQUIRED") return text.needsPassword
  if (app.code === "SSH_SECRET_REQUIRED") {
    return strings.connections.ssh.testNeedsSecret
  }
  return app.message
}
