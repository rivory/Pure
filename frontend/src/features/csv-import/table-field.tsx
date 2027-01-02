import { useId, useMemo, useState, type Ref } from "react"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Input } from "@/shared/ui/input"
import type { ImportTable } from "./use-shown-table"

const text = strings.csvImport

const SHOWN = 8

// The tables whose name holds a text, those whose name starts with it first.
export function findTables(
  tables: readonly ImportTable[],
  typed: string,
): ImportTable[] {
  const q = typed.trim().toLowerCase()
  const rank = (t: ImportTable) =>
    t.table.toLowerCase().startsWith(q) || t.label.toLowerCase().startsWith(q)
      ? 0
      : 1
  return tables
    .filter((t) => t.label.toLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b))
}

// A field that finds the table by its name, for any number of tables.
export function TableField({
  tables,
  value,
  input,
  onPick,
}: {
  tables: readonly ImportTable[]
  value: string
  input?: Ref<HTMLInputElement>
  onPick: (table: ImportTable) => void
}) {
  const id = useId()
  // What is typed. Null while the list is closed, when the field has the table.
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const open = query !== null
  const found = useMemo(
    () => (query === null ? [] : findTables(tables, query)),
    [tables, query],
  )
  const shown = found.slice(0, SHOWN)

  const type = (next: string | null) => {
    setQuery(next)
    setActive(0)
  }
  const choose = (table: ImportTable | undefined) => {
    if (!table) return
    type(null)
    onPick(table)
  }

  return (
    <div className="relative">
      <label className="grid gap-1 text-xs text-ps-text2">
        {text.table}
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
          value={query ?? value}
          placeholder={text.tablePlaceholder}
          className="bg-ps-bg text-ps-text"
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
              choose(shown[active])
            }
          }}
          // The window asks for it, and leaves the first Escape to the list.
          data-open={open || undefined}
        />
      </label>
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 rounded-lg border border-ps-edge bg-ps-card p-1 shadow-ps">
          <ul id={id} role="listbox" aria-label={text.table}>
            {shown.map((table, i) => (
              <li
                key={table.label}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                title={table.label}
                // The field keeps the focus.
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(table)}
                className={cn(
                  "h-7 cursor-default truncate rounded-md px-2 text-sm leading-7",
                  i === active && "bg-ps-raise",
                )}
              >
                {table.label}
              </li>
            ))}
          </ul>
          {found.length === 0 || found.length > SHOWN ? (
            <p role="status" className="px-2 py-1 text-xs text-ps-muted">
              {found.length === 0
                ? text.tableNone
                : text.tableMore(found.length - SHOWN)}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
