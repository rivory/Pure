import { useId, useMemo, useState, type Ref } from "react"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Input } from "@/shared/ui/input"
import { findTables, type Graph, type GraphTable } from "./graph"

const text = strings.relations

const SHOWN = 8

// A field that picks one table by its name, for any number of tables.
export function TablePicker({
  graph,
  label,
  value,
  input,
  onPick,
}: {
  graph: Graph
  label: string
  value?: GraphTable
  input?: Ref<HTMLInputElement>
  onPick: (table: GraphTable) => void
}) {
  const id = useId()
  // What is typed. Null while the list is closed, when the field has the table.
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const open = query !== null
  const found = useMemo(
    () => (query === null ? [] : findTables(graph, query)),
    [graph, query],
  )
  const shown = found.slice(0, SHOWN)

  const type = (next: string | null) => {
    setQuery(next)
    setActive(0)
  }
  const pick = (table: GraphTable | undefined) => {
    if (!table) return
    type(null)
    onPick(table)
  }

  return (
    <div className="relative">
      <label className="flex flex-col gap-1 text-xs text-ps-text2">
        {label}
        <Input
          ref={input}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-autocomplete="list"
          aria-activedescendant={
            open && shown[active] ? `${id}-${active}` : undefined
          }
          autoComplete="off"
          spellCheck={false}
          value={query ?? value?.label ?? ""}
          placeholder={text.pathPlaceholder}
          className="h-8"
          onChange={(e) => type(e.target.value)}
          onClick={(e) => {
            if (open) return
            e.currentTarget.select()
            type("")
          }}
          onBlur={() => type(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              if (!open) return type("")
              const step = e.key === "ArrowDown" ? 1 : -1
              setActive(
                (active + step + shown.length) % Math.max(shown.length, 1),
              )
            } else if (e.key === "Enter" && open) {
              e.preventDefault()
              pick(shown[active])
            } else if (e.key === "Escape") {
              // The layer leaves an Escape to an open list.
              type(null)
            }
          }}
        />
      </label>
      {open && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-lg border border-ps-edge bg-ps-card p-1 shadow-ps">
          <ul id={id} role="listbox" aria-label={label}>
            {shown.map((table, i) => (
              <li
                key={table.id}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                title={table.label}
                // The field keeps the focus.
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => pick(table)}
                className={cn(
                  "h-7 cursor-default truncate rounded-md px-2 leading-7",
                  i === active && "bg-ps-raise",
                )}
              >
                {table.label}
              </li>
            ))}
          </ul>
          {found.length !== shown.length || found.length === 0 ? (
            <p role="status" className="px-2 py-1 text-xs text-ps-muted">
              {found.length === 0
                ? text.findNone(query.trim())
                : text.findMore(found.length - SHOWN)}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
