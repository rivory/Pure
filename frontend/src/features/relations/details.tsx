import { useEffect, useMemo, useRef, useState } from "react"
import { X } from "lucide-react"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnections } from "@/features/connections/queries"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import {
  endText,
  findTables,
  joinSql,
  type Graph,
  type GraphTable,
  type Link,
} from "./graph"

const text = strings.relations

const FOUND = 6

// The panel beside "One table" and the list: where the user is, a finder and
// the way back. `table` is the one in the middle, if there is one.
export function TableDetails({
  graph,
  connectionId,
  title,
  table,
  back,
  onBack,
  onGo,
  onBrowse,
}: {
  graph: Graph
  connectionId: string
  title: string
  table?: GraphTable
  back?: GraphTable
  onBack: () => void
  onGo: (table: GraphTable) => void
  onBrowse: (table: GraphTable) => void
}) {
  const { data: connections } = useConnections()
  const connection = connections?.find((c) => connectionKey(c) === connectionId)
  const [query, setQuery] = useState("")
  const total = useMemo(() => findTables(graph, "").length, [graph])
  const found = useMemo(() => findTables(graph, query), [graph, query])

  const go = (to: GraphTable) => {
    setQuery("")
    onGo(to)
  }

  return (
    <>
      <div>
        <h3 className="text-base font-medium wrap-anywhere">{title}</h3>
        <p className="text-xs text-ps-muted">
          {text.totals(total, graph.links.length, connection?.name ?? "")}
        </p>
      </div>
      {back && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="max-w-full self-start"
          onClick={onBack}
        >
          <span className="truncate">{text.back(back.label)}</span>
        </Button>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (query.trim() && found[0]) go(found[0])
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-ps-text2">
          {text.find}
          <Input
            value={query}
            placeholder={text.findPlaceholder(total)}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8"
          />
        </label>
      </form>
      {found.length > 0 && (
        <ul aria-label={text.find}>
          {found.slice(0, FOUND).map((t) => (
            <li key={t.id}>
              <button
                type="button"
                title={t.label}
                onClick={() => go(t)}
                className="h-7 w-full truncate rounded-lg px-2 text-left hover:bg-ps-raise"
              >
                {t.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="text-xs text-ps-muted empty:hidden">
        {found.length === 0
          ? text.findNone(query.trim())
          : found.length > FOUND
            ? text.findMore(found.length - FOUND)
            : ""}
      </p>
      {table && (
        <Button
          type="button"
          size="sm"
          className="self-start"
          disabled={!table.canSelect}
          onClick={() => onBrowse(table)}
        >
          {text.browse}
        </Button>
      )}
    </>
  )
}

// The panel of one link: what it does on a delete, a missing index, and the
// SELECT that joins its two tables.
export function LinkDetails({
  link,
  onClose,
  onOpenSql,
}: {
  link: Link
  onClose: () => void
  onOpenSql: () => void
}) {
  // It takes the place of another panel, so the focus follows.
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])

  const { from, to } = link
  const start = endText(from, link.fromColumns)

  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <h3
          ref={heading}
          tabIndex={-1}
          className="text-base font-medium wrap-anywhere"
        >
          {text.linkTitle(from.label, to.label)}
        </h3>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={text.closeLink}
          className="size-7 flex-none"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <p className="text-xs wrap-anywhere text-ps-muted">
        {text.linkEnds(start, endText(to, link.toColumns))}
        <br />
        {text.constraint(link.name)}
      </p>
      <p className="text-ps-text2">
        {text.deleteRule(link.onDelete, from.label, to.label)}
      </p>
      {!link.indexed && <p className="text-ps-warn">{text.noIndex(start)}</p>}
      <pre className="flex-none rounded-lg border border-ps-line bg-ps-bg p-3 font-mono text-xs leading-5 whitespace-pre-wrap">
        {joinSql(link)}
      </pre>
      <Button
        type="button"
        size="sm"
        className="self-start"
        onClick={onOpenSql}
      >
        {text.openSql}
      </Button>
    </>
  )
}
