import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react"
import { cn } from "@/shared/lib/utils"
import { Input } from "@/shared/ui/input"

// The shape the Saved and History tabs share: a search, a list and a hint. One
// row of the list is reached with Tab, the others with the arrows, which also
// lead from the search into the list.
export function ListPanel({
  search,
  onSearch,
  searchLabel,
  listLabel,
  message,
  hint,
  listRef,
  onScroll,
  children,
}: {
  search: string
  onSearch: (search: string) => void
  searchLabel: string
  listLabel: string
  // What is said in place of the rows, when there are none.
  message: { text: string; failed?: boolean } | null
  hint: string
  listRef: RefObject<HTMLUListElement | null>
  onScroll?: () => void
  children: ReactNode
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
      <Input
        aria-label={searchLabel}
        placeholder={searchLabel}
        value={search}
        onChange={(e) => {
          onSearch(e.target.value)
          // Another list: from its start.
          listRef.current?.parentElement?.scrollTo?.({ top: 0 })
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown") return
          e.preventDefault()
          rowButtons(listRef.current)[0]?.focus()
        }}
        className="h-8 flex-none"
      />
      <div className="min-h-0 flex-1 overflow-auto" onScroll={onScroll}>
        {message && (
          <p
            role={message.failed ? "alert" : "status"}
            className={cn(
              "p-2 text-xs",
              message.failed ? "text-ps-err" : "text-ps-muted",
            )}
          >
            {message.text}
          </p>
        )}
        <ul
          ref={listRef}
          aria-label={listLabel}
          hidden={message !== null}
          onKeyDown={moveFocus}
          className="flex flex-col gap-1"
        >
          {children}
        </ul>
      </div>
      <p className="flex-none px-2 text-xs text-ps-muted">{hint}</p>
    </div>
  )
}

const rowButtons = (list: HTMLElement | null) =>
  Array.from(list?.querySelectorAll<HTMLElement>("[data-row]") ?? [])

function moveFocus(e: KeyboardEvent<HTMLElement>) {
  // A form in place of a row has these keys for itself.
  if ((e.target as Element).closest("form, [role=alert]")) return
  const rows = rowButtons(e.currentTarget)
  const at = rows.findIndex((row) =>
    row.closest("li")?.contains(e.target as Node),
  )
  const to = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    Home: 0,
    End: rows.length - 1,
  }[e.key]
  if (at < 0 || to === undefined) return
  e.preventDefault()
  rows[to]?.focus()
}

// Which row Tab reaches: the one that had the focus last, if it is still there,
// or else `preferred`, or the first. `focusRow` moves the focus to a row once it
// is on screen; the field of a form can be in its place now.
export function useRowFocus(ids: number[], preferred?: number) {
  const listRef = useRef<HTMLUListElement>(null)
  const [last, setLast] = useState<number | null>(null)
  const wanted = useRef<number | null>(null)

  useEffect(() => {
    if (wanted.current === null) return
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-row="${wanted.current}"]`,
    )
    if (!row) return
    wanted.current = null
    row.focus()
  })

  // The row that had the focus is gone, as its new name does not match the
  // search for one: the focus goes to the search, and not to nowhere.
  const gone = last !== null && !ids.includes(last)
  useEffect(() => {
    if (!gone || document.activeElement !== document.body) return
    listRef.current?.closest("[role=tabpanel]")?.querySelector("input")?.focus()
  }, [gone])

  return {
    listRef,
    current:
      [last, preferred].find((id) => id != null && ids.includes(id)) ?? ids[0],
    setLast,
    focusRow: (id: number) => {
      wanted.current = id
    },
  }
}

// The two lines of a row, as one button.
export function RowButton({
  id,
  className,
  onOpen,
  ...props
}: { id: number; onOpen: () => void } & Omit<
  ComponentProps<"button">,
  "id" | "onClick"
>) {
  return (
    <button
      type="button"
      data-row={id}
      // The second click of a double click does not open it again.
      onClick={(e) => {
        if (e.detail < 2) onOpen()
      }}
      className={cn(
        "flex h-11 w-full min-w-0 flex-col items-start justify-center rounded-md px-2 text-left text-sm outline-none transition-colors hover:bg-ps-raise focus-visible:ring-2 focus-visible:ring-ps-link focus-visible:ring-inset",
        className,
      )}
      {...props}
    />
  )
}
