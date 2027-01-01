import { useEffect, useMemo, useRef, useState } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { toAppError } from "@/api"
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
  joinSql,
  mostLinked,
  tableId,
  type GraphTable,
  type OnLink,
} from "./graph"
import { LinkList } from "./link-list"
import { OneTable } from "./one-table"
import { useRelationsStore, type RelationsTarget } from "./store"

const text = strings.relations

// The relations of a database, over the SQL screen and under the top bar. It
// opens at once, without an entrance (the canvas, Sql.dc.html).
export function RelationsLayer() {
  const target = useRelationsStore((s) => s.target)
  const close = useRelationsStore((s) => s.close)
  const focus = useReturnFocus()
  // It closed to open a tab, whose editor has the focus.
  const leaving = useRef(false)
  // Escape closes the details of a link before it closes the layer.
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

  const [view, setView] = useState<"table" | "list">("table")
  const [centreId, setCentreId] = useState(() =>
    target.schema !== undefined && target.table !== undefined
      ? tableId(target.schema, target.table)
      : "",
  )
  // The tables passed through, the last one last.
  const [trail, setTrail] = useState<string[]>([])
  const [linkId, setLinkId] = useState<string | null>(null)

  // A table that was dropped since gives way to the one with the most links.
  const centre = graph?.tables.get(centreId) ?? start
  const link = graph?.links.find((l) => l.id === linkId)
  const back = graph?.tables.get(trail.at(-1) ?? "")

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
    setLinkId(null)
    linkOpener.current?.focus()
  }

  useEffect(() => {
    onEscape.current = () => {
      if (!link) return false
      closeLink()
      return true
    }
    return () => {
      onEscape.current = null
    }
  })

  const ready = !!graph && !!centre && !!start
  const name = data?.database || database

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
            {(["table", "list"] as const).map((v) => (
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
            view === "table" ? (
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
            {link ? (
              <LinkDetails
                key={link.id}
                link={link}
                onClose={closeLink}
                onOpenSql={() =>
                  onLeave(() =>
                    // It does not run.
                    useTabsStore.getState().openTab({
                      connectionId,
                      database,
                      queryText: joinSql(link),
                      title: text.sqlTitle(link.from.name, link.to.name),
                    }),
                  )
                }
              />
            ) : (
              <TableDetails
                graph={graph}
                connectionId={connectionId}
                title={view === "table" ? centre.label : name}
                table={view === "table" ? centre : undefined}
                back={view === "table" ? back : undefined}
                onBack={() => back && show(back.id, trail.slice(0, -1))}
                onGo={go}
                onBrowse={(table) =>
                  onLeave(() =>
                    browseTable(
                      connectionId,
                      database,
                      table.schema,
                      table.name,
                    ),
                  )
                }
              />
            )}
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
