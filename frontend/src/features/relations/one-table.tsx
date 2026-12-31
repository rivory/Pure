import { useState, type RefObject } from "react"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import {
  neighbours,
  type Graph,
  type GraphTable,
  type Link,
  type OnLink,
} from "./graph"

const text = strings.relations

// How many tables a side shows, and how many columns the table in the middle.
const CAP = 6
const MAX_COLUMNS = 12

// A table in the middle, the tables it points to on the left and those that
// point to it on the right. The arrows go the way the keys point.
export function OneTable({
  graph,
  centre,
  heading,
  onGo,
  onLink,
}: {
  graph: Graph
  centre: GraphTable
  heading: RefObject<HTMLHeadingElement | null>
  onGo: (table: GraphTable) => void
  onLink: OnLink
}) {
  const { out, into } = neighbours(graph, centre.id)
  const parent = centre.parent ? graph.tables.get(centre.parent) : undefined
  const [all, setAll] = useState({ out: false, into: false })
  // A long side starts at the top, where the table in the middle then is.
  const long = (all.out && out.length > CAP) || (all.into && into.length > CAP)
  const more = Math.max(centre.columns.length - MAX_COLUMNS, 0)

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 px-6 pt-4 pb-6">
      <p className="text-ps-text2">
        {parent ? (
          <>
            {text.partition(centre.label)}{" "}
            <button
              type="button"
              className="text-ps-link hover:underline"
              onClick={() => onGo(parent)}
            >
              {parent.label}
            </button>
          </>
        ) : (
          text.showing(centre.label)
        )}
      </p>
      <div
        className={cn(
          "grid grid-cols-[minmax(0,1fr)_208px_minmax(0,1fr)] gap-x-6 gap-y-3",
          long ? "items-start" : "items-center",
        )}
      >
        <h3 className="col-start-1 text-xs text-ps-muted">
          {text.pointsTo(out.length)}
        </h3>
        <h3 className="col-start-3 pl-6 text-xs text-ps-muted">
          {text.pointedAt(into.length)}
        </h3>

        <Side
          side="out"
          title={text.pointsTo(out.length)}
          none={text.pointsToNone(centre.label)}
          links={all.out ? out : out.slice(0, CAP)}
          long={long}
          onGo={onGo}
          onLink={onLink}
        />
        <div className="relative col-start-2 rounded-xl border border-ps-edge bg-ps-card">
          {into.length > 0 && <Arrow long={long} />}
          <h3
            ref={heading}
            tabIndex={-1}
            title={centre.label}
            className="truncate rounded-t-xl border-b border-ps-line px-3 py-1.5 font-medium"
          >
            {centre.label}
          </h3>
          <ul className="py-1 font-mono text-xs leading-6">
            {centre.columns.slice(0, MAX_COLUMNS).map((c) => (
              <li key={c.name} className="flex justify-between gap-2 px-3">
                <span className="truncate" title={c.name}>
                  {c.name}
                </span>
                <span
                  className="max-w-24 flex-none truncate text-ps-muted"
                  title={c.type}
                >
                  {c.type}
                </span>
              </li>
            ))}
            {more > 0 && (
              <li className="px-3 font-sans text-ps-muted">
                {text.moreColumns(more)}
              </li>
            )}
          </ul>
        </div>
        <Side
          side="into"
          title={text.pointedAt(into.length)}
          none={text.pointedAtNone(centre.label)}
          links={all.into ? into : into.slice(0, CAP)}
          long={long}
          onGo={onGo}
          onLink={onLink}
        />

        {(["out", "into"] as const).map((side) => {
          const hidden = (side === "out" ? out : into).length - CAP
          return hidden > 0 ? (
            <button
              key={side}
              type="button"
              aria-expanded={all[side]}
              onClick={() => setAll((s) => ({ ...s, [side]: !s[side] }))}
              className={cn(
                "row-start-3 h-8 rounded-lg border border-dashed border-ps-edge text-ps-text2 hover:bg-ps-raise",
                side === "out" ? "col-start-1 mr-6" : "col-start-3 ml-6",
              )}
            >
              {all[side] ? text.fewer : text.more(hidden)}
            </button>
          ) : null
        })}
      </div>
    </div>
  )
}

// The lines are drawn with boxes: one from each card to a trunk beside them,
// and one from the trunk to the table in the middle.
const line = "absolute bg-ps-muted"

// An arrow head pointing left, on the right edge of what it points to.
function Arrow({ long }: { long: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute -right-1.5 -mt-1 border-y-4 border-r-6 border-transparent border-r-ps-muted",
        long ? "top-6.5" : "top-1/2",
      )}
    />
  )
}

function Side({
  side,
  title,
  none,
  links,
  long,
  onGo,
  onLink,
}: {
  side: "out" | "into"
  title: string
  none: string
  links: Link[]
  long: boolean
  onGo: (table: GraphTable) => void
  onLink: OnLink
}) {
  const left = side === "out"
  const place = left ? "col-start-1 row-start-2" : "col-start-3 row-start-2"
  if (links.length === 0) {
    return <p className={cn(place, "text-xs text-ps-muted")}>{none}</p>
  }

  return (
    <div className={cn(place, "relative", left ? "pr-6" : "pl-6")}>
      <span
        aria-hidden="true"
        className={cn(
          line,
          "top-6.5 bottom-6.5 w-0.5",
          left ? "right-0" : "left-0",
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          line,
          "-mt-px h-0.5 w-6",
          long ? "top-6.5" : "top-1/2",
          left ? "-right-6" : "-left-6",
        )}
      />
      <ul aria-label={title} className="flex flex-col gap-3">
        {links.map((link) => {
          const table = left ? link.to : link.from
          const self = link.from.id === link.to.id
          const via = text.via(
            link.fromColumns.join(", "),
            link.toColumns.join(", "),
          )
          return (
            <li
              key={link.id}
              className="relative flex h-13 flex-col items-start justify-center rounded-xl border border-ps-edge bg-ps-card px-3 hover:border-ps-link"
            >
              <span
                aria-hidden="true"
                className={cn(
                  line,
                  "top-1/2 -mt-px h-0.5 w-6",
                  // One more pixel, for the border of the card.
                  left ? "-right-6.25" : "-left-6.25",
                )}
              />
              {left && <Arrow long={false} />}
              {self ? (
                <span className="max-w-full truncate font-medium">
                  {text.itself(table.label)}
                </span>
              ) : (
                // It covers the card, except for the link below.
                <button
                  type="button"
                  title={table.label}
                  onClick={() => onGo(table)}
                  className="max-w-full truncate text-left font-medium after:absolute after:inset-0"
                >
                  {table.label}
                </button>
              )}
              <button
                type="button"
                title={text.linkDetails(via)}
                aria-label={text.linkDetails(via)}
                onClick={(e) => onLink(link, e.currentTarget)}
                className="relative z-10 max-w-full truncate text-left font-mono text-xs leading-4 text-ps-muted hover:text-ps-link hover:underline"
              >
                {via}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
