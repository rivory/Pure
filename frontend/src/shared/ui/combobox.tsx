import { useId, useMemo, useState, type Ref } from "react"
import { cn } from "@/shared/lib/utils"
import { Input } from "@/shared/ui/input"

const SHOWN = 8

// A field that finds one thing by its name, among any number of them. Escape
// closes the open list, and the window around it must let it.
export function Combobox<S, T extends { label: string }>({
  label,
  source,
  find,
  value,
  placeholder,
  none,
  more,
  input,
  className,
  onPick,
}: {
  label: string
  // What find looks in, and the function: both stay the same between renders.
  source: S
  find: (source: S, typed: string) => T[]
  value: string
  placeholder: string
  // What the list says when nothing is found, and when it does not show all.
  none: (typed: string) => string
  more: (count: number) => string
  input?: Ref<HTMLInputElement>
  className?: string
  onPick: (item: T) => void
}) {
  const id = useId()
  // What is typed. Null while the list is closed, when the field has the value.
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const open = query !== null
  const found = useMemo(
    () => (query === null ? [] : find(source, query)),
    [find, source, query],
  )
  const shown = found.slice(0, SHOWN)

  const type = (next: string | null) => {
    setQuery(next)
    setActive(0)
  }
  const pick = (item: T | undefined) => {
    if (!item) return
    type(null)
    onPick(item)
  }

  return (
    <div className="relative">
      <label className="grid gap-1 text-xs text-ps-text2">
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
          value={query ?? value}
          placeholder={placeholder}
          className={className}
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
              type(null)
            }
          }}
        />
      </label>
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 rounded-lg border border-ps-edge bg-ps-card p-1 shadow-ps">
          <ul id={id} role="listbox" aria-label={label}>
            {shown.map((item, i) => (
              <li
                key={i}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                title={item.label}
                // The field keeps the focus.
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => pick(item)}
                className={cn(
                  "h-7 cursor-default truncate rounded-md px-2 leading-7",
                  i === active && "bg-ps-raise",
                )}
              >
                {item.label}
              </li>
            ))}
          </ul>
          {found.length === 0 || found.length > SHOWN ? (
            <p role="status" className="px-2 py-1 text-xs text-ps-muted">
              {found.length === 0
                ? none(query.trim())
                : more(found.length - SHOWN)}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
