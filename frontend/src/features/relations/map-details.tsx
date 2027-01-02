import { useEffect, useRef } from "react"
import { X } from "lucide-react"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Combobox } from "@/shared/ui/combobox"
import {
  findTables,
  neighbours,
  pathSql,
  type Graph,
  type GraphTable,
  type OnLink,
} from "./graph"
import type { Path } from "./paths"

const text = strings.relations

const MAX_COLUMNS = 12

function Heading({
  title,
  close,
  onClose,
}: {
  title: string
  close: string
  onClose: () => void
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <h3 className="text-base font-medium wrap-anywhere">{title}</h3>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={close}
        className="size-7 flex-none"
        onClick={onClose}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  )
}

// The panel of the table that is picked on the map: its columns and its links.
export function MapTable({
  graph,
  table,
  onLink,
  onClose,
  onBrowse,
  onFindPath,
}: {
  graph: Graph
  table: GraphTable
  onLink: OnLink
  onClose: () => void
  onBrowse: () => void
  onFindPath: () => void
}) {
  const { out, into } = neighbours(graph, table.id)
  const more = table.columns.length - MAX_COLUMNS

  return (
    <>
      <Heading title={table.label} close={text.closeTable} onClose={onClose} />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={!table.canSelect}
          onClick={onBrowse}
        >
          {text.browse}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onFindPath}>
          {text.findPath}
        </Button>
      </div>
      {[
        { title: text.pointsTo(out.length), links: out, left: true },
        { title: text.pointedAt(into.length), links: into, left: false },
      ].map(
        ({ title, links, left }) =>
          links.length > 0 && (
            <div key={title}>
              <h4 className="text-xs text-ps-muted">{title}</h4>
              <ul aria-label={title} className="-mx-2">
                {links.map((link) => {
                  const other = left ? link.to : link.from
                  const via = link.fromColumns.join(", ")
                  return (
                    <li key={link.id}>
                      <button
                        type="button"
                        onClick={(e) => onLink(link, e.currentTarget)}
                        className="flex w-full flex-col rounded-lg px-2 py-1 text-left hover:bg-ps-raise"
                      >
                        <span className="wrap-anywhere">{other.label}</span>
                        <span className="font-mono text-xs leading-4 wrap-anywhere text-ps-muted">
                          {via}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          ),
      )}
      <ul className="font-mono text-xs leading-6">
        {table.columns.slice(0, MAX_COLUMNS).map((c) => (
          <li key={c.name} className="flex justify-between gap-2">
            <span className="truncate" title={c.name}>
              {c.name}
            </span>
            <span
              className="max-w-28 flex-none truncate text-ps-muted"
              title={c.type}
            >
              {c.type}
            </span>
          </li>
        ))}
        {more > 0 && (
          <li className="font-sans text-ps-muted">{text.moreColumns(more)}</li>
        )}
      </ul>
    </>
  )
}

// What tells the paths apart: the tables between, and the columns when two
// paths pass the same tables.
function pathText(path: Path, all: readonly Path[]) {
  const through = (p: Path) =>
    p.tables
      .slice(1, -1)
      .map((t) => t.label)
      .join(", ")
  const mine = through(path)
  const steps = text.pathSteps(path.links.length, mine)
  const alone = all.every((p) => p === path || through(p) !== mine)
  if (alone) return steps
  const columns = path.links.map((l) => l.fromColumns.join(", ")).join(", ")
  return `${steps}, ${text.pathKeys(columns)}`
}

// The panel of the map when no table is picked: what it shows, and the path
// between two tables.
export function PathPanel({
  graph,
  title,
  totals,
  notes,
  from,
  to,
  paths,
  picked,
  focusTo,
  onFrom,
  onTo,
  onPick,
  onClose,
  onOpenSql,
}: {
  graph: Graph
  title: string
  totals: string
  // How to read the map.
  notes: string[]
  from?: GraphTable
  to?: GraphTable
  paths: readonly Path[]
  picked: number
  // It was opened to choose the second table.
  focusTo: boolean
  onFrom: (table: GraphTable) => void
  onTo: (table: GraphTable) => void
  onPick: (path: number) => void
  onClose: () => void
  onOpenSql: (path: Path) => void
}) {
  const toInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focusTo) toInput.current?.focus()
  }, [focusTo])

  const both = from && to
  const path = paths[picked]
  const picker = {
    source: graph,
    find: findTables,
    placeholder: text.pathPlaceholder,
    none: text.findNone,
    more: text.findMore,
  }

  return (
    <>
      {both ? (
        <Heading
          title={text.linkTitle(from.label, to.label)}
          close={text.closePath}
          onClose={onClose}
        />
      ) : (
        <>
          <div>
            <h3 className="text-base font-medium wrap-anywhere">{title}</h3>
            <p className="text-xs text-ps-muted">{totals}</p>
          </div>
          {notes.map((note, i) => (
            <p
              key={note}
              className={i === 0 ? "text-ps-text2" : "text-xs text-ps-muted"}
            >
              {note}
            </p>
          ))}
          <h4 className="text-xs text-ps-muted">{text.pathGroup}</h4>
        </>
      )}
      <Combobox
        {...picker}
        key="from"
        label={text.pathFrom}
        value={from?.label ?? ""}
        onPick={onFrom}
      />
      <Combobox
        {...picker}
        key="to"
        label={text.pathTo}
        value={to?.label ?? ""}
        input={toInput}
        onPick={onTo}
      />
      <p role="status" className="text-ps-text2 empty:hidden">
        {both && !path
          ? from.id === to.id
            ? text.pathSame
            : text.pathNone(from.label, to.label)
          : ""}
      </p>
      {both && path && (
        <>
          <ul aria-label={text.paths} className="flex flex-col gap-0.5">
            {paths.map((p, i) => (
              <li key={i}>
                <button
                  type="button"
                  aria-pressed={i === picked}
                  onClick={() => onPick(i)}
                  className={cn(
                    "w-full rounded-lg px-2 py-1 text-left wrap-anywhere hover:bg-ps-raise",
                    i === picked ? "bg-ps-raise" : "text-ps-text2",
                  )}
                >
                  {pathText(p, paths)}
                </button>
              </li>
            ))}
          </ul>
          <pre className="flex-none rounded-lg border border-ps-line bg-ps-bg p-3 font-mono text-xs leading-5 whitespace-pre-wrap">
            {pathSql(path.tables, path.links)}
          </pre>
          <Button
            type="button"
            size="sm"
            className="self-start"
            onClick={() => onOpenSql(path)}
          >
            {text.openSql}
          </Button>
        </>
      )}
    </>
  )
}
