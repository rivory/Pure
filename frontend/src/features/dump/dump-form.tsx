import { type FormEvent } from "react"
import { useQuery } from "@tanstack/react-query"
import { dump, toAppError, type DumpTools } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { strings } from "@/shared/strings"
import { toastFailure, toastInfo } from "@/shared/toast"
import { Button } from "@/shared/ui/button"
import {
  closeDump,
  setDraft,
  startDump,
  useDumpStore,
  type DumpTarget,
} from "./dump-store"
import { Body, CommandLine, Footer, Segments } from "./parts"
import { SchemaPicker, TablePicker } from "./pickers"

const text = strings.dump

// What to dump and how, once there is a pg_dump that can do it.
export function DumpForm({
  target,
  name,
  connection,
}: {
  target: DumpTarget
  // The name of the database.
  name: string
  connection: string
}) {
  const draft = useDumpStore((s) => s.draft)
  const starting = useDumpStore((s) => s.starting)
  const { connectionId, database } = target
  const tools = useQuery({
    queryKey: queryKeys.dumpTools(connectionId, database),
    queryFn: () => dump.findTools(connectionId, database),
    // One can be installed at any time.
    staleTime: 0,
    gcTime: 0,
    meta: { silent: true },
  })

  async function choose() {
    try {
      const tool = await dump.choosePgDump()
      if (!tool) return
      const { data } = await tools.refetch()
      if (data && tool.major < data.needed) {
        toastInfo(text.chosenTooOld(tool.version, data.needed))
      }
    } catch (e) {
      toastFailure(text.chooseFailed, toAppError(e).message)
    }
  }

  const cancel = (
    <Button
      type="button"
      variant="ghost"
      disabled={starting}
      onClick={closeDump}
    >
      {text.cancel}
    </Button>
  )
  const again = (label: string) => (
    <Button
      type="button"
      // What had the focus is gone.
      autoFocus
      disabled={tools.isFetching}
      onClick={() => void tools.refetch()}
    >
      {label}
    </Button>
  )

  if (tools.error) {
    return (
      <>
        <Body>
          <div role="alert" className="grid gap-1 text-sm">
            <p className="font-medium text-ps-err">{text.checkFailed}</p>
            <p className="break-words text-ps-text2">
              {toAppError(tools.error).message}
            </p>
          </div>
        </Body>
        <Footer>
          {cancel}
          {again(strings.common.tryAgain)}
        </Footer>
      </>
    )
  }
  if (tools.data && !tools.data.tool) {
    return (
      <>
        <Missing tools={tools.data} />
        <Footer>
          {cancel}
          <Button type="button" variant="outline" onClick={() => void choose()}>
            {text.choose}
          </Button>
          {again(text.checkAgain)}
        </Footer>
      </>
    )
  }

  const tool = tools.data?.tool
  const { scope, content, format } = draft
  const empty = scope !== "database" && draft[scope].length === 0

  function submit(event: FormEvent) {
    event.preventDefault()
    void startDump(name)
  }

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col">
      <Body>
        <p className="text-sm text-ps-muted">
          {text.source(connection, tools.data?.server ?? "")}
        </p>
        <div className="grid gap-2">
          <Segments
            label={text.what}
            options={text.scopes}
            value={scope}
            onChange={(scope) => setDraft({ scope })}
          />
          {scope === "schemas" && <SchemaPicker target={target} />}
          {scope === "tables" && <TablePicker target={target} />}
          {scope !== "database" && (
            <p className="text-xs text-ps-muted">{text.leftOut[scope]}</p>
          )}
        </div>
        <div className="grid gap-1.5">
          <div className="flex flex-wrap gap-x-6 gap-y-4">
            <Segments
              label={text.content}
              options={text.contents}
              value={content}
              onChange={(content) => setDraft({ content })}
            />
            <Segments
              label={text.format}
              options={text.formats}
              value={format}
              onChange={(format) => setDraft({ format })}
            />
          </div>
          <p className="text-xs text-ps-muted">
            {text.formats[format]}: {text.formatHints[format]}
          </p>
        </div>
      </Body>
      <div className="flex h-11 flex-none items-center gap-2 border-t border-ps-line px-6 text-xs text-ps-muted">
        {tool ? (
          <>
            <span className="flex-none text-ps-text2">
              {text.uses(tool.version)}
            </span>
            <span
              className="min-w-0 flex-1 truncate font-mono"
              title={tool.path}
            >
              {tool.path}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={starting}
              onClick={() => void choose()}
            >
              {text.choose}
            </Button>
          </>
        ) : (
          <span role="status">{text.checking}</span>
        )}
      </div>
      <Footer>
        {cancel}
        <Button type="submit" disabled={!tool || starting || empty}>
          {text.save}
        </Button>
      </Footer>
    </form>
  )
}

// No pg_dump can do it: which one is needed, and how to get it.
function Missing({ tools }: { tools: DumpTools }) {
  const newest = tools.found[0]
  const found = newest ? `${newest.version} (${newest.path})` : ""

  return (
    <Body>
      <div className="grid gap-3 text-sm text-ps-text2">
        <h3 className="font-medium text-ps-text">
          {text.missingTitle(tools.needed)}
        </h3>
        <p className="break-words">
          {tools.systemRoots
            ? text.systemRoots(found)
            : newest
              ? text.tooOld(tools.server, found)
              : text.missing}
        </p>
        {tools.install ? (
          <>
            <p>{text.install}</p>
            <CommandLine command={tools.install} />
          </>
        ) : (
          <p>{text.installNone}</p>
        )}
        <p>{text.installElsewhere}</p>
      </div>
    </Body>
  )
}
