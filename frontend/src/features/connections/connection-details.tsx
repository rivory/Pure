import type { ReactNode } from "react"
import { toAppError, type model } from "@/api"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Kbd } from "@/shared/ui/kbd"
import { ConnectionEditDialog } from "./connection-edit-dialog"
import { environment } from "./environment"
import { useDuplicateConnection, useTestConnection } from "./queries"
import { sslModeLabel } from "./ssl-mode-select"

const text = strings.connections.manage

// What a connection is, and what can be done with it. Give it the connection's
// key: the result of a test belongs to that one.
export function ConnectionDetails({
  connection,
  onConnect,
  onDuplicated,
  onDelete,
}: {
  connection: model.Connection
  onConnect: () => void
  onDuplicated: (copy: model.Connection) => void
  onDelete: () => void
}) {
  const test = useTestConnection()
  const duplicate = useDuplicateConnection()
  const { name, username, host, port, database, ssh } = connection
  const where = environment(connection)

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <h3 className="text-base font-medium break-words">{name}</h3>
        <p
          data-native-menu
          className="font-mono text-xs leading-5 break-all text-ps-text2 select-text"
        >
          {username}@{host}:{port}/{database || "postgres"}
        </p>
        <dl className="mt-4 grid grid-cols-[120px_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <Fact name={text.environment}>
            <span className={cn(where === "production" && "text-ps-err")}>
              {text.environments[where]}
            </span>
          </Fact>
          <Fact name={text.security}>{sslModeLabel(connection.sslMode)}</Fact>
          <Fact name={text.password}>
            {connection.savePassword ? text.passwordSaved : text.passwordAsked}
          </Fact>
          {ssh?.enabled && (
            <Fact name={text.tunnel}>
              {ssh.user}@{ssh.host}:{ssh.port}
            </Fact>
          )}
          {connection.readOnly && (
            <Fact name={text.access}>{text.readOnly}</Fact>
          )}
          {connection.statementTimeout > 0 && (
            <Fact name={text.timeout}>
              {text.seconds(connection.statementTimeout)}
            </Fact>
          )}
        </dl>
        {/* Always there, so that a screen reader announces its changes. */}
        <div role="status" className="mt-4 text-sm break-words">
          {test.isPending && <p className="text-ps-text2">{text.testing}</p>}
          {test.isSuccess && <p className="text-ps-ok">{text.works}</p>}
          {test.isError && (
            <p className="text-ps-err">{testError(test.error)}</p>
          )}
        </div>
      </div>
      <div className="flex flex-none flex-wrap items-center gap-2 px-6 pb-5">
        <Button type="button" onClick={onConnect}>
          {text.connect}
          <Kbd aria-hidden className="border-current text-inherit">
            ↵
          </Kbd>
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={test.isPending}
          aria-label={text.testName(name)}
          onClick={() => test.mutate(connection)}
        >
          {text.test}
        </Button>
        <ConnectionEditDialog
          connection={connection}
          dialogTrigger={
            <Button
              type="button"
              variant="outline"
              aria-label={text.editName(name)}
            >
              {text.edit}
            </Button>
          }
        />
        <Button
          type="button"
          variant="outline"
          disabled={duplicate.isPending}
          aria-label={text.duplicateName(name)}
          onClick={() =>
            duplicate.mutate(connection, { onSuccess: onDuplicated })
          }
        >
          {text.duplicate}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="ml-auto text-ps-err hover:text-ps-err"
          aria-label={strings.connections.deleteConnection(name)}
          onClick={onDelete}
        >
          {text.delete}
        </Button>
      </div>
    </div>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ps-muted">{name}</dt>
      <dd className="break-words">{children}</dd>
    </>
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
