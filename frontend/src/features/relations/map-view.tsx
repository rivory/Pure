import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useMotionStore } from "@/features/settings/motion-store"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import {
  neighbours,
  type Graph,
  type GraphTable,
  type Link,
  type OnLink,
} from "./graph"
import { layoutMap, type Card, type CardRow, type Line } from "./layout"
import type { Path } from "./paths"

const text = strings.relations

// The map shrinks to fit its space, down to where its names can be read. Below
// that it scrolls.
const MIN_SCALE = 0.75

// What stands out on the map. The rest is dimmed.
export interface Lit {
  tables: ReadonlySet<string>
  links: ReadonlySet<string>
  // The tables to bring into view.
  show: string[]
}

// The table and every one it is linked with.
function around(graph: Graph, id: string): Lit {
  const { out, into } = neighbours(graph, id)
  return {
    tables: new Set([
      id,
      ...out.map((l) => l.to.id),
      ...into.map((l) => l.from.id),
    ]),
    links: new Set([...out, ...into].map((l) => l.id)),
    show: [id],
  }
}

// The one to light up: a link, a table, or a path.
export function litBy(
  graph: Graph,
  pick: {
    link?: Link
    table?: string
    path?: Path
  },
): Lit | null {
  const { link, table, path } = pick
  if (link) {
    const ends = [link.from.id, link.to.id]
    return { tables: new Set(ends), links: new Set([link.id]), show: ends }
  }
  if (table) return around(graph, table)
  if (path) {
    const ids = path.tables.map((t) => t.id)
    return {
      tables: new Set(ids),
      links: new Set(path.links.map((l) => l.id)),
      show: ids,
    }
  }
  return null
}

type Arrow = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown"
const ways: Record<Arrow, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

// The nearest table in a direction. One that is off to the side counts as
// further away.
function nearest(cards: Card[], from: Card, [dx, dy]: [number, number]) {
  let best: Card | undefined
  let least = Infinity
  for (const card of cards) {
    const x = card.x + card.width / 2 - from.x - from.width / 2
    const y = card.y + card.height / 2 - from.y - from.height / 2
    const ahead = x * dx + y * dy
    const aside = Math.abs(x * dy) + Math.abs(y * dx)
    if (ahead <= 0) continue
    // Up and down stay in the column when they can.
    const far = ahead + aside * (dy ? 4 : 1)
    if (far < least) {
      least = far
      best = card
    }
  }
  return best
}

// The tables and the links between them, drawn. The links are for the mouse:
// with the keyboard they are in the details of a table.
export function MapView({
  graph,
  links,
  lit,
  selected,
  onTable,
  onLink,
  onClear,
}: {
  graph: Graph
  links: readonly Link[]
  lit: Lit | null
  selected?: string
  onTable: (table: GraphTable) => void
  onLink: OnLink
  onClear: () => void
}) {
  const map = useMemo(() => layoutMap(links), [links])
  const scroller = useRef<HTMLDivElement>(null)
  const cards = useRef(new Map<string, HTMLButtonElement>())
  // Null until the space is measured.
  const [fitted, setFitted] = useState<number | null>(null)
  const scale = fitted ?? 1
  const [hover, setHover] = useState("")
  // The one table that Tab stops at.
  const [last, setLast] = useState("")

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    const fit = () => {
      const { offsetWidth: width, offsetHeight: height } = element
      // Nothing to measure in a test.
      if (width === 0 || height === 0) return
      const space = Math.min(width / map.width, height / map.height, 1)
      setFitted(Math.max(space, MIN_SCALE))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [map])

  // What is picked comes into view, unless all of it is there.
  const show = lit?.show.join("\n") ?? ""
  useEffect(() => {
    const element = scroller.current
    const ids = new Set(show.split("\n"))
    const boxes = map.cards.filter((c) => ids.has(c.table.id))
    if (!element || boxes.length === 0 || fitted === null) return
    const left = Math.min(...boxes.map((c) => c.x)) * scale
    const right = Math.max(...boxes.map((c) => c.x + c.width)) * scale
    const top = Math.min(...boxes.map((c) => c.y)) * scale
    const bottom = Math.max(...boxes.map((c) => c.y + c.height)) * scale
    const { scrollLeft, scrollTop, clientWidth, clientHeight } = element
    if (
      left >= scrollLeft &&
      right <= scrollLeft + clientWidth &&
      top >= scrollTop &&
      bottom <= scrollTop + clientHeight
    ) {
      return
    }
    element.scrollTo({
      left: (left + right - clientWidth) / 2,
      top: (top + bottom - clientHeight) / 2,
      behavior:
        useMotionStore.getState().level === "full" ? "smooth" : "instant",
    })
  }, [show, map, fitted, scale])

  const shown = lit ?? (hover ? around(graph, hover) : null)
  const stop = [last, selected].find((id) =>
    map.cards.some((c) => c.table.id === id),
  )
  const tabStop = stop ?? map.cards[0]?.table.id

  const onKeyDown = (event: React.KeyboardEvent) => {
    const way = ways[event.key as Arrow]
    const from = map.cards.find((c) => c.table.id === tabStop)
    if (!way || !from || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    const next = nearest(map.cards, from, way)
    if (next) cards.current.get(next.table.id)?.focus()
  }

  return (
    <div ref={scroller} className="flex h-full overflow-auto" onClick={onClear}>
      <div
        className="relative m-auto flex-none overflow-hidden"
        style={{ width: map.width * scale, height: map.height * scale }}
      >
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{
            width: map.width,
            height: map.height,
            transform: `scale(${scale})`,
          }}
        >
          <svg
            aria-hidden="true"
            width={map.width}
            height={map.height}
            className="pointer-events-none absolute inset-0"
          >
            <g
              className={cn(
                "text-ps-muted transition-opacity duration-(--ps-dur-fast)",
                shown && "opacity-25",
              )}
            >
              {map.lines.map((line) => (
                <LineShape key={line.link.id} line={line} draw />
              ))}
            </g>
            <g className="text-ps-link">
              {map.lines
                .filter((line) => shown?.links.has(line.link.id))
                .map((line) => (
                  <LineShape key={line.link.id} line={line} strong />
                ))}
              {/* A dot along each line, the way the key points. Those of the
                  dimmed lines are hidden, not removed, so the others go on. */}
              {map.lines.map((line, i) => {
                const seconds = Math.max(1.6, line.length / 90)
                const on = shown?.links.has(line.link.id)
                return (
                  <path
                    key={line.link.id}
                    d={line.path}
                    pathLength={100}
                    className={cn(
                      "map-flow fill-none stroke-current",
                      shown && !on && "invisible",
                    )}
                    strokeWidth={on ? 9 : 6}
                    strokeLinecap="round"
                    style={{
                      animationDuration: `${seconds}s`,
                      // Each starts at another place, always the same one.
                      animationDelay: `${-((i * 0.37) % 1) * seconds}s`,
                    }}
                  />
                )
              })}
            </g>
            {map.lines.map((line) => (
              <path
                key={line.link.id}
                data-link={line.link.name}
                d={line.hit}
                className="cursor-pointer fill-none stroke-transparent hover:stroke-ps-link/20"
                strokeWidth={14}
                pointerEvents="stroke"
                onClick={(event) => {
                  event.stopPropagation()
                  const opener = cards.current.get(line.link.from.id)
                  if (opener) onLink(line.link, opener)
                }}
              />
            ))}
          </svg>
          <ul aria-label={text.map} onKeyDown={onKeyDown}>
            {map.cards.map((card) => {
              const { id } = card.table
              return (
                <li key={id}>
                  <TableCard
                    card={card}
                    graph={graph}
                    lit={!shown || shown.tables.has(id)}
                    strong={!!shown?.tables.has(id)}
                    selected={id === selected}
                    tabStop={id === tabStop}
                    button={(element) => {
                      if (element) cards.current.set(id, element)
                      else cards.current.delete(id)
                    }}
                    onPoint={(on) => setHover(on ? id : "")}
                    onFocus={(event) => {
                      setLast(id)
                      // With the keyboard, the focus points.
                      if (event.currentTarget.matches(":focus-visible")) {
                        setHover(id)
                      }
                    }}
                    onClick={(event) => {
                      event.stopPropagation()
                      // Not every webview focuses a button that is clicked.
                      event.currentTarget.focus()
                      onTable(card.table)
                    }}
                  />
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </div>
  )
}

// A line with a fork at the table that has the key and a dot at its target.
function LineShape({
  line,
  strong,
  draw,
}: {
  line: Line
  strong?: boolean
  draw?: boolean
}) {
  const { start, end } = line
  const apex = start.x + start.side * 9
  return (
    <>
      <path
        d={line.path}
        pathLength={100}
        className={cn("fill-none stroke-current", draw && "map-line")}
        strokeWidth={strong ? 2.5 : 1.5}
      />
      <path
        d={`M${start.x} ${start.y - 5}L${apex} ${start.y}L${start.x} ${start.y + 5}`}
        className="fill-none stroke-current"
        strokeWidth={strong ? 2.5 : 1.5}
        strokeLinejoin="round"
      />
      <circle
        cx={end.x + end.side * 4}
        cy={end.y}
        r={4}
        className="fill-current"
      />
    </>
  )
}

const marks: Record<CardRow["mark"], string> = {
  key: text.rowKey,
  link: text.rowLink,
  "": "",
}

function TableCard({
  card,
  graph,
  lit,
  strong,
  selected,
  tabStop,
  button,
  onPoint,
  onFocus,
  onClick,
}: {
  card: Card
  graph: Graph
  lit: boolean
  strong: boolean
  selected: boolean
  tabStop: boolean
  button: (element: HTMLButtonElement | null) => void
  onPoint: (on: boolean) => void
  onFocus: (event: React.FocusEvent<HTMLButtonElement>) => void
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  const { table, rows, more } = card
  const { out, into } = neighbours(graph, table.id)
  return (
    <button
      ref={button}
      type="button"
      title={table.label}
      aria-label={text.card(table.label, out.length, into.length)}
      aria-pressed={selected}
      tabIndex={tabStop ? 0 : -1}
      onPointerEnter={() => onPoint(true)}
      onPointerLeave={() => onPoint(false)}
      onFocus={onFocus}
      onBlur={() => onPoint(false)}
      onClick={onClick}
      className={cn(
        "absolute flex flex-col rounded-xl border border-ps-edge bg-ps-card text-left transition-opacity duration-(--ps-dur-fast)",
        strong && "border-ps-link",
        selected && "ring-1 ring-ps-link",
        !lit && "opacity-45 dark:opacity-30",
      )}
      style={{
        left: card.x,
        top: card.y,
        width: card.width,
        height: card.height,
      }}
    >
      <span className="block h-7.5 w-full flex-none truncate border-b border-ps-line px-3 leading-7.5 font-medium">
        {table.label}
      </span>
      {rows.map((row) => (
        <span
          key={row.name}
          className="flex h-6 w-full flex-none justify-between gap-2 overflow-hidden px-3 font-mono text-xs leading-6 text-ps-text2"
        >
          {/* A long type gives way to the name. */}
          <span className={cn("truncate", !row.mark && "flex-none")}>
            {row.name}
          </span>
          <span
            className={cn("text-ps-muted", row.mark ? "flex-none" : "truncate")}
          >
            {marks[row.mark] || row.type}
          </span>
        </span>
      ))}
      {more > 0 && (
        <span className="px-3 text-xs leading-6 text-ps-muted">
          {text.moreColumns(more)}
        </span>
      )}
    </button>
  )
}
