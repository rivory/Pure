import { useState, type ReactNode } from "react"
import {
  toAppError,
  type Definitions,
  type Relation,
  type Snapshot,
} from "@/api"
import { hasRelations } from "@/features/relations/graph"
import { useRelationsStore } from "@/features/relations/store"
import { useDefinitions, useSnapshotFor } from "@/features/schema/queries"
import { browseTable } from "@/features/schema/schema-tree"
import { copy } from "@/shared/lib/copy"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { createTable, createView } from "./ddl"

const text = strings.structure

interface Target {
  connectionId: string
  database: string
  schema: string
  table: string
}

// What a table or view is made of. Its columns and links come from the same
// structure as the sidebar, and a Refresh there brings all of it up to date. The
// constraints, the indexes and the SELECT of a view follow a moment later: they
// are read for this one only.
export function StructureView({ target }: { target: Target }) {
  const { connectionId, database, schema, table } = target
  const { data, error, isPending } = useSnapshotFor(connectionId, database)
  const [view, setView] = useState<"overview" | "ddl">("overview")

  const rel = data?.schemas
    .find((s) => s.name === schema)
    ?.relations.find((r) => r.name === table)
  const definitions = useDefinitions(connectionId, database, data, rel)

  if (!rel) {
    return (
      <p role="status" className="p-4 text-sm text-ps-text2">
        {error
          ? toAppError(error).message
          : isPending
            ? text.reading
            : text.gone(`${schema}.${table}`)}
      </p>
    )
  }
  const isTable = rel.kind === "table" || rel.kind === "partitioned"
  const isView = rel.kind === "view" || rel.kind === "matview"
  const defs = definitions.data
  // The server may have no SELECT to give for a view.
  const hasDdl = isTable || (isView && (!defs || !!defs.definition))
  const shown = hasDdl ? view : "overview"
  const ddl =
    hasDdl && defs
      ? (isTable ? createTable : createView)(schema, { ...rel, ...defs })
      : ""
  const notRead = definitions.error ? (
    <div role="alert" className="flex flex-col items-start gap-2 text-sm">
      <span className="text-ps-err">{text.definitionsFailed}</span>
      <span className="text-ps-text2">
        {toAppError(definitions.error).message}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void definitions.refetch()}
      >
        {strings.common.tryAgain}
      </Button>
    </div>
  ) : !defs ? (
    <p role="status" className="text-sm text-ps-text2">
      {text.reading}
    </p>
  ) : null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-none flex-wrap items-center gap-2 border-b border-ps-line px-4 py-2">
        <h2 className="font-mono text-sm">
          {schema}.{table}
        </h2>
        <span className="text-xs text-ps-muted">{text.kinds[rel.kind]}</span>
        <div className="flex-1" />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!rel.canSelect}
          onClick={() => browseTable(connectionId, database, schema, table)}
        >
          {text.browse}
        </Button>
        {hasRelations(data, schema, rel.kind) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => useRelationsStore.getState().open(target)}
          >
            {strings.relations.show}
          </Button>
        )}
        {hasDdl && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!ddl}
            onClick={() => void copy(ddl, text.copied)}
          >
            {text.copyDdl(rel.kind)}
          </Button>
        )}
      </div>
      {hasDdl && (
        <div className="flex flex-none gap-1 px-4 pt-2">
          {(["overview", "ddl"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn(
                "rounded-md px-3 py-1 text-sm",
                view === v ? "bg-ps-raise text-ps-text" : "text-ps-muted",
              )}
            >
              {text[v]}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {shown === "ddl" ? (
          (notRead ?? (
            <>
              <p className="mb-2 text-xs text-ps-muted">{text.ddlNote}</p>
              <pre className="font-mono text-xs whitespace-pre-wrap">{ddl}</pre>
            </>
          ))
        ) : (
          <>
            <Overview snapshot={data!} schema={schema} rel={rel} defs={defs} />
            {notRead}
          </>
        )}
      </div>
    </div>
  )
}

function Section({
  title,
  head,
  rows,
}: {
  title: string
  head: string[]
  rows: ReactNode[][]
}) {
  if (rows.length === 0) return null

  return (
    <section aria-label={title} className="mb-6">
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      <div className="overflow-x-auto rounded-lg border border-ps-line">
        <table className="w-full border-separate border-spacing-0 font-mono text-xs">
          <thead>
            <tr>
              {head.map((h) => (
                <th
                  key={h}
                  className="h-10 border-b border-ps-line bg-ps-card px-3 text-left font-sans text-sm font-normal"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((cells, i) => (
              <tr key={i} className="*:border-b last:*:border-b-0">
                {cells.map((cell, j) => (
                  <td key={j} className="h-7 border-ps-line px-3 py-1">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function Overview({
  snapshot,
  schema,
  rel,
  defs,
}: {
  snapshot: Snapshot
  schema: string
  rel: Relation
  defs: Definitions | undefined
}) {
  const keys = snapshot.foreignKeys ?? []
  const out = keys.filter(
    (k) => k.fromSchema === schema && k.fromTable === rel.name,
  )
  const into = keys.filter(
    (k) => k.toSchema === schema && k.toTable === rel.name,
  )
  const link = (s: string, t: string, columns: string[]) =>
    `${s}.${t} (${columns.join(", ")})`

  return (
    <>
      <Section
        title={text.columns}
        head={[text.name, text.type, text.nullable, text.fallback]}
        rows={(rel.columns ?? []).map((c) => [
          c.name,
          c.type,
          c.notNull ? text.no : text.yes,
          c.identity ? text.identity : (c.default ?? ""),
        ])}
      />
      <Section
        title={text.links}
        head={[text.from, text.to]}
        rows={[
          ...out.map((k) => [
            k.fromColumns.join(", "),
            link(k.toSchema, k.toTable, k.toColumns),
          ]),
          ...into.map((k) => [
            link(k.fromSchema, k.fromTable, k.fromColumns),
            k.toColumns.join(", "),
          ]),
        ]}
      />
      <Section
        title={text.indexes}
        head={[text.name, text.definition]}
        rows={(defs?.indexes ?? []).map((i) => [i.name, i.definition])}
      />
      <Section
        title={text.constraints}
        head={[text.name, text.definition]}
        rows={(defs?.constraints ?? []).map((c) => [c.name, c.definition])}
      />
      {defs?.definition && (
        <section aria-label={text.definition} className="mb-6">
          <h3 className="mb-2 text-sm font-medium">{text.definition}</h3>
          <pre className="rounded-lg border border-ps-line px-4 py-3 font-mono text-xs whitespace-pre-wrap">
            {defs.definition}
          </pre>
        </section>
      )}
    </>
  )
}
