import { size } from "@/features/sql/results/format-cell"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { backToDraft, cancelDump, closeDump, type DumpJob } from "./dump-store"
import { Body, CommandLine, Footer } from "./parts"

const text = strings.dump

// A dump that is going on, and how it ended.
export function DumpJobView({ job }: { job: DumpJob }) {
  if (job.status === "running") return <Running job={job} />
  if (job.status === "done") return <Done job={job} />

  return (
    <>
      <Body>
        <div role="status" className="grid gap-3 text-sm">
          {job.error && job.status === "failed" && (
            <>
              <p className="break-words text-ps-err">{job.error.message}</p>
              {job.error.detail && <Words>{job.error.detail}</Words>}
            </>
          )}
          <p className="text-ps-text2">{text.nothingWritten}</p>
        </div>
      </Body>
      <Footer>
        <Button type="button" variant="ghost" onClick={backToDraft}>
          {text.back}
        </Button>
        <Button type="button" autoFocus onClick={closeDump}>
          {text.close}
        </Button>
      </Footer>
    </>
  )
}

function Running({ job }: { job: DumpJob }) {
  const { table, tables, bytes } = job.progress

  return (
    <>
      <Body>
        <p className="text-sm break-words text-ps-text2">
          {text.writing(job.file, job.folder)} {text.keepWorking}
        </p>
        <div
          role="progressbar"
          aria-label={text.progress}
          className="ps-prog h-2 rounded"
        />
        <div className="flex gap-4 text-sm text-ps-muted">
          <span className="min-w-0 flex-1 truncate" title={table || undefined}>
            {table ? text.table(table) : text.readingStructure}
          </span>
          <span className="flex-none tabular-nums">
            {text.written(tables, size(bytes))}
          </span>
        </div>
      </Body>
      <Footer>
        <Button type="button" variant="ghost" onClick={closeDump}>
          {text.hide}
        </Button>
        <Button
          type="button"
          className="bg-ps-warn text-ps-onwarn hover:bg-ps-warn/90"
          disabled={job.cancelling}
          onClick={() => void cancelDump()}
        >
          {job.cancelling ? text.stopping : text.stop}
        </Button>
      </Footer>
    </>
  )
}

function Done({ job }: { job: DumpJob }) {
  const { scope, content, schemas, format } = job.draft
  const how =
    content === "data" ? "data" : scope === "tables" ? "tables" : "all"

  return (
    <>
      <Body>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-ps-muted">{text.file}</dt>
          <dd className="min-w-0 font-mono text-xs leading-5 break-all select-text">
            {job.path}
          </dd>
          <dt className="text-ps-muted">{text.size}</dt>
          <dd className="tabular-nums">{size(job.progress.bytes)}</dd>
        </dl>
        {job.progress.warnings && (
          <section aria-label={text.warnings} className="grid gap-1.5 text-sm">
            <h3 className="font-medium text-ps-warn">{text.warnings}</h3>
            <Words>{job.progress.warnings}</Words>
          </section>
        )}
        <section aria-label={text.restore} className="grid gap-1.5 text-sm">
          <h3 className="font-medium">{text.restore}</h3>
          {job.restore ? (
            <>
              <p className="text-ps-text2">{text.restoreHow[how]}</p>
              <CommandLine command={job.restore} />
            </>
          ) : (
            <p className="text-ps-text2">{text.restoreNone[format]}</p>
          )}
          {format === "plain" && (
            <p className="text-xs text-ps-muted">{text.restoreElsewhere}</p>
          )}
          {scope === "schemas" &&
            content !== "data" &&
            schemas.includes("public") && (
              <p className="text-xs text-ps-muted">{text.restoreSchemas}</p>
            )}
        </section>
      </Body>
      <Footer>
        <Button type="button" variant="ghost" onClick={backToDraft}>
          {text.another}
        </Button>
        <Button type="button" autoFocus onClick={closeDump}>
          {text.close}
        </Button>
      </Footer>
    </>
  )
}

// What pg_dump said, as it said it.
function Words({ children }: { children: string }) {
  return (
    <pre
      tabIndex={0}
      className="max-h-48 overflow-auto rounded-lg border border-ps-line bg-ps-bg p-3 font-mono text-xs leading-5 whitespace-pre-wrap select-text"
    >
      {children}
    </pre>
  )
}
