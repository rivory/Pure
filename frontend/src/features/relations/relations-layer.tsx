import { useEffect, useMemo, useRef, useState } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { flushSync } from "react-dom"
import { toAppError } from "@/api"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnections } from "@/features/connections/queries"
import { useSnapshotFor } from "@/features/schema/queries"
import { browseTable } from "@/features/schema/schema-tree"
import { useTabsStore } from "@/features/sql/tabs-store"
import { useReturnFocus } from "@/shared/hooks/use-return-focus"
import { ignoreToaster } from "@/shared/lib/toaster"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { DialogOverlay } from "@/shared/ui/dialog"
import { Kbd } from "@/shared/ui/kbd"
import { Skeleton } from "@/shared/ui/skeleton"
import { LinkDetails, TableDetails } from "./details"
import {
  buildGraph,
  findTables,
  joinSql,
  mostLinked,
  pathSql,
  tableId,
  type GraphTable,
  type OnLink,
} from "./graph"
import { MAP_LIMIT } from "./layout"
import { LinkList } from "./link-list"
import { MapTable, PathPanel } from "./map-details"
import { litBy, MapView } from "./map-view"
import { OneTable } from "./one-table"
import { findPaths } from "./paths"
import { useRelationsStore, type RelationsTarget } from "./store"

const text = strings.relations

type View = "map" | "table" | "list"

// The relations of a database, over the SQL screen and under the top bar. It
// opens at once, without an entrance (the canvas, Sql.dc.html).
export function RelationsLayer() {
  const target = useRelationsStore((s) => s.target)
  const close = useRelationsStore((s) => s.close)
  const focus = useReturnFocus()
  // It closed to open a tab, whose editor has the focus.
  const leaving = useRef(false)
  // Escape closes what is picked before it closes the layer.
  const onEscape = useRef<(() => boolean) | null>(null)

  if (!target) return null

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && close()}>
      <DialogPrimitive.Portal>
        <DialogOverlay className="animate-none!" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-x-2 top-12 bottom-2 z-50 flex flex-col overflow-hidden rounded-lg border border-ps-line bg-ps-bg text-body text-ps-text shadow-ps focus:outline-none"
          onInteractOutside={ignoreToaster()}
          onOpenAutoFocus={focus.remember}
          onCloseAutoFocus={(event) => {
            if (leaving.current) event.preventDefault()
            else focus.giveBack(event)
            leaving.current = false
          }}
          onEscapeKeyDown={(event) => {
            if (onEscape.current?.()) event.preventDefault()
          }}
        >
          <Relations
            target={target}
            onEscape={onEscape}
            onLeave={(open) => {
              leaving.current = true
              close()
              open()
            }}
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function Relations({
  target,
  onEscape,
  onLeave,
}: {
  target: RelationsTarget
  onEscape: React.RefObject<(() => boolean) | null>
  // Closes the layer and opens something in its place.
  onLeave: (open: () => void) => void
}) {
  const { connectionId, database } = target
  const { data, error, isFetching, refetch } = useSnapshotFor(
    connectionId,
    database,
  )
  const graph = useMemo(() => (data ? buildGraph(data) : null), [data])
  const start = useMemo(() => (graph ? mostLinked(graph) : undefined), [graph])

  // The tables with a link: what the map draws, when they are not too many.
  const linked = useMemo(
    () =>
      new Set([...(graph?.out.keys() ?? []), ...(graph?.into.keys() ?? [])]),
    [graph],
  )
  const drawable = linked.size <= MAP_LIMIT

  const asked =
    target.schema !== undefined && target.table !== undefined
      ? tableId(target.schema, target.table)
      : ""
  // The map first, unless it cannot show what was asked for.
  const [chosen, setView] = useState<View | null>(null)
  const missing = !!graph?.tables.has(asked) && !linked.has(asked)
  const view = chosen ?? (drawable && !missing ? "map" : "table")
  // The table in the middle of "One table", and the one picked on the map.
  const [centreId, setCentreId] = useState(asked)
  const [pickedId, setPickedId] = useState(asked)
  // The tables passed through, the last one last.
  const [trail, setTrail] = useState<string[]>([])
  const [linkId, setLinkId] = useState<string | null>(null)
  const [ends, setEnds] = useState({ from: "", to: "", focusTo: false })
  const [pathIndex, setPathIndex] = useState(0)

  // A table that was dropped since gives way to the one with the most links.
  const centre = graph?.tables.get(centreId) ?? start
  const picked = drawable ? graph?.tables.get(pickedId) : undefined
  const link = graph?.links.find((l) => l.id === linkId)
  const back = graph?.tables.get(trail.at(-1) ?? "")

  const pathFrom = graph?.tables.get(ends.from)
  const pathTo = graph?.tables.get(ends.to)
  const paths = useMemo(
    () => (graph ? findPaths(graph, ends.from, ends.to) : []),
    [graph, ends.from, ends.to],
  )
  const path = paths[pathIndex]
  // Without a path, its two ends still stand out.
  const shown =
    path ??
    (pathFrom && pathTo ? { tables: [pathFrom, pathTo], links: [] } : undefined)
  // A large database has only the tables of the path drawn.
  const drawn = drawable
    ? graph?.links
    : path && path.tables.length <= MAP_LIMIT
      ? path.links
      : undefined

  // The button that opened the details of a link, to give the focus back.
  const linkOpener = useRef<HTMLElement | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // Counts the moves to another table. What had the focus may be gone after
  // one, so the name of the table gets it.
  const [moves, setMoves] = useState(0)
  useEffect(() => {
    if (moves === 0) return
    if (scroller.current) scroller.current.scrollTop = 0
    heading.current?.focus({ preventScroll: true })
  }, [moves])

  const show = (id: string, passed: string[]) => {
    setMoves((n) => n + 1)
    setCentreId(id)
    setPickedId(id)
    setTrail(passed)
    setLinkId(null)
    setView("table")
  }
  const go = (table: GraphTable) =>
    show(
      table.id,
      centre && centre.id !== table.id ? [...trail, centre.id] : trail,
    )
  const openLink: OnLink = (picked, opener) => {
    linkOpener.current = opener
    setLinkId(picked.id)
  }
  const closeLink = () => {
    // The panel it came from is hidden until then, and cannot take the focus.
    flushSync(() => setLinkId(null))
    linkOpener.current?.focus()
  }
  const setPath = (next: Partial<typeof ends>) => {
    setEnds({ ...ends, focusTo: false, ...next })
    setPathIndex(0)
  }
  const pick = (table: GraphTable) => {
    if (!drawable) return go(table)
    setPickedId(table.id)
    setCentreId(table.id)
    setTrail([])
    setLinkId(null)
  }
  const findPath = (from?: GraphTable) => {
    // The keys of a partition are on its table.
    setPath({
      from:
        (from?.parent && !linked.has(from.id) ? from.parent : from?.id) ?? "",
      to: "",
      focusTo: true,
    })
    setPickedId("")
    setLinkId(null)
    setView("map")
  }
  // Lets go of what was picked last. False when nothing is.
  const letGo = () => {
    if (link) closeLink()
    else if (view === "map" && picked) setPickedId("")
    else if (view === "map" && (pathFrom || pathTo))
      setPath({ from: "", to: "" })
    else return false
    return true
  }

  useEffect(() => {
    onEscape.current = () => {
      // An open list of tables closes itself.
      const { activeElement } = document
      return activeElement?.getAttribute("aria-expanded") === "true" || letGo()
    }
    return () => {
      onEscape.current = null
    }
  })

  const { data: connections } = useConnections()
  const connection = connections?.find((c) => connectionKey(c) === connectionId)
  const openSql = (queryText: string, title: string) =>
    onLeave(() =>
      // It does not run.
      useTabsStore
        .getState()
        .openTab({ connectionId, database, queryText, title }),
    )
  const browse = (table: GraphTable) =>
    onLeave(() => browseTable(connectionId, database, table.schema, table.name))
  const ready = !!graph && !!centre && !!start
  const name = data?.database || database
  const total = useMemo(
    () => (graph ? findTables(graph, "").length : 0),
    [graph],
  )
  const totals = text.totals(
    total,
    graph?.links.length ?? 0,
    connection?.name ?? "",
  )

  return (
    <>
      <header className="flex h-12 flex-none items-center gap-4 border-b border-ps-line bg-ps-side pr-2 pl-4">
        <DialogPrimitive.Title className="text-base font-medium">
          {text.title}
        </DialogPrimitive.Title>
        {ready && (
          <div
            role="group"
            aria-label={text.viewLabel}
            className="flex gap-0.5 rounded-lg border border-ps-line p-0.5"
          >
            {(["map", "table", "list"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => {
                  setView(v)
                  setLinkId(null)
                }}
                className={cn(
                  "rounded-md px-3 py-0.5",
                  view === v ? "bg-ps-raise text-ps-text" : "text-ps-text2",
                )}
              >
                {text.views[v]}
              </button>
            ))}
          </div>
        )}
        <DialogPrimitive.Close asChild>
          <Button type="button" size="sm" variant="outline" className="ml-auto">
            {text.close}
            <Kbd>esc</Kbd>
          </Button>
        </DialogPrimitive.Close>
      </header>

      <div className="flex min-h-0 flex-1">
        <div ref={scroller} className="min-w-0 flex-1 overflow-auto">
          {ready ? (
            view === "map" ? (
              drawn ? (
                <MapView
                  graph={graph}
                  links={drawn}
                  lit={litBy(graph, { link, table: picked?.id, path: shown })}
                  selected={picked?.id}
                  onTable={pick}
                  onLink={openLink}
                  onClear={letGo}
                />
              ) : (
                <Message title={text.tooMany(linked.size)}>
                  <p className="max-w-md text-balance text-ps-text2">
                    {path
                      ? text.longPath(path.tables.length)
                      : text.tooManyHint}
                  </p>
                  <div className="mt-2 flex gap-2">
                    {(["table", "list"] as const).map((v) => (
                      <Button
                        key={v}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setView(v)}
                      >
                        {text.views[v]}
                      </Button>
                    ))}
                  </div>
                </Message>
              )
            ) : view === "table" ? (
              <OneTable
                key={centre.id}
                graph={graph}
                centre={centre}
                heading={heading}
                onGo={go}
                onLink={openLink}
              />
            ) : (
              <LinkList
                links={graph.links}
                picked={link?.id}
                onLink={openLink}
              />
            )
          ) : graph ? (
            <Message title={text.empty(name)}>
              <p className="text-ps-text2">{text.emptyHint}</p>
            </Message>
          ) : error && !isFetching ? (
            <Message alert title={text.failed}>
              <p className="font-mono text-xs">{toAppError(error).message}</p>
              <Button
                type="button"
                className="mt-2"
                onClick={() => void refetch()}
              >
                {strings.common.tryAgain}
              </Button>
            </Message>
          ) : (
            <Loading />
          )}
        </div>

        {ready && (
          <aside
            aria-label={text.details}
            className="flex w-[clamp(256px,25vw,288px)] flex-none flex-col gap-3 overflow-auto border-l border-ps-line bg-ps-side p-4"
          >
            {link && (
              <LinkDetails
                key={link.id}
                link={link}
                onClose={closeLink}
                onOpenSql={() =>
                  openSql(
                    joinSql(link),
                    text.sqlTitle(link.from.name, link.to.name),
                  )
                }
              />
            )}
            {/* It stays, with what was typed and the button to go back to. */}
            <div className={link ? "hidden" : "contents"}>
              {view !== "map" ? (
                <TableDetails
                  graph={graph}
                  title={view === "table" ? centre.label : name}
                  totals={totals}
                  table={view === "table" ? centre : undefined}
                  back={view === "table" ? back : undefined}
                  onBack={() => back && show(back.id, trail.slice(0, -1))}
                  onGo={go}
                  onBrowse={browse}
                  onFindPath={() =>
                    findPath(view === "table" ? centre : undefined)
                  }
                />
              ) : picked ? (
                <MapTable
                  graph={graph}
                  table={picked}
                  onLink={openLink}
                  onClose={() => setPickedId("")}
                  onBrowse={() => browse(picked)}
                  onFindPath={() => findPath(picked)}
                />
              ) : (
                <PathPanel
                  graph={graph}
                  title={name}
                  totals={totals}
                  notes={
                    drawable
                      ? [
                          text.mapHint,
                          text.mapLegend,
                          ...(total > linked.size
                            ? [text.mapUnlinked(total - linked.size)]
                            : []),
                        ]
                      : []
                  }
                  from={pathFrom}
                  to={pathTo}
                  paths={paths}
                  picked={pathIndex}
                  focusTo={ends.focusTo}
                  onFrom={(table) => setPath({ from: table.id })}
                  onTo={(table) => setPath({ to: table.id })}
                  onPick={setPathIndex}
                  onClose={() => setPath({ from: "", to: "" })}
                  onOpenSql={({ tables, links }) =>
                    openSql(
                      pathSql(tables, links),
                      text.sqlTitle(tables[0].name, tables.at(-1)!.name),
                    )
                  }
                />
              )}
            </div>
          </aside>
        )}
      </div>
    </>
  )
}

function Message({
  title,
  alert,
  children,
}: {
  title: string
  alert?: boolean
  children: React.ReactNode
}) {
  return (
    <div
      role={alert ? "alert" : undefined}
      className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
    >
      <h3 className={cn("text-base font-medium", alert && "text-ps-err")}>
        {title}
      </h3>
      {children}
    </div>
  )
}

// The shape of "One table": a table between two columns of others.
function Loading() {
  const side = [0, 1, 2].map((i) => <Skeleton key={i} className="h-13" />)
  return (
    <div
      role="status"
      aria-label={text.reading}
      className="mx-auto grid h-full max-w-3xl grid-cols-[1fr_208px_1fr] items-center gap-12 p-6"
    >
      <div className="flex flex-col gap-3">{side}</div>
      <Skeleton className="h-40" />
      <div className="flex flex-col gap-3">{side}</div>
    </div>
  )
}
