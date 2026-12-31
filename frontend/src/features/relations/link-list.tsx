import { useState } from "react"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { endText, type Link, type OnLink } from "./graph"

const text = strings.relations

// How many rows are drawn at once.
const PAGE = 500

const cell = "border-b border-ps-line px-3 py-2 text-left font-normal"

// Every link of the database, one row each.
export function LinkList({
  links,
  picked,
  onLink,
}: {
  links: readonly Link[]
  picked: string | undefined
  onLink: OnLink
}) {
  const [shown, setShown] = useState(PAGE)
  const hidden = links.length - shown

  return (
    <>
      <table className="w-full border-collapse">
        <thead className="sticky top-0 bg-ps-bg text-ps-muted">
          <tr>
            {[text.column, text.target, text.onDelete, text.indexed].map(
              (head) => (
                <th key={head} scope="col" className={cell}>
                  {head}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody className="font-mono text-xs">
          {links.slice(0, shown).map((link) => (
            <tr
              key={link.id}
              className={cn(link.id === picked && "bg-ps-raise")}
            >
              <td className={cn(cell, "w-[45%] wrap-anywhere")}>
                <button
                  type="button"
                  onClick={(e) => onLink(link, e.currentTarget)}
                  className="text-left hover:text-ps-link hover:underline"
                >
                  {endText(link.from, link.fromColumns)}
                </button>
              </td>
              <td className={cn(cell, "w-[30%] wrap-anywhere")}>
                {endText(link.to, link.toColumns)}
              </td>
              <td className={cn(cell, "whitespace-nowrap")}>{link.onDelete}</td>
              <td className={cn(cell, !link.indexed && "text-ps-warn")}>
                {link.indexed ? text.yes : text.no}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {hidden > 0 && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="m-3"
          onClick={() => setShown(shown + PAGE)}
        >
          {text.more(Math.min(hidden, PAGE))}
        </Button>
      )}
    </>
  )
}
