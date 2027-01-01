import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Kbd } from "@/shared/ui/kbd"

const text = strings.editing

// How many characters fit on one line of the field.
const LINE = 60

// A text field only holds \n. These say how to give back the breaks a value had,
// or null for a mix that the field would change.
export function lineBreak(value: string): "\n" | "\r\n" | null {
  if (!value.includes("\r")) return "\n"
  return /\r(?!\n)|(?:^|[^\r])\n/.test(value) ? null : "\r\n"
}

// The field a cell becomes while it is edited. Enter stages what it holds, Esc
// leaves the cell as it was, Tab goes on to the next one. Shift+Enter starts a
// new line. Leaving the field any other way stages it, so nothing typed is lost.
export function CellEditor({
  initial,
  load,
  label,
  placeholder,
  onStage,
  onClose,
  onTab,
}: {
  // What to start from, null for NULL. Without it, `load` reads it.
  initial?: string | null
  load?: () => Promise<string | null>
  label: string
  // What an empty field says, when it does not start from NULL.
  placeholder?: string
  // `start` is the text the field started from. It is not called when nothing
  // was typed.
  onStage: (value: string, start: string | null) => void
  // `keyboard`: the keys closed it, so the table takes the focus back.
  onClose: (keyboard: boolean) => void
  onTab: (by: 1 | -1) => void
}) {
  // Undefined while it is read.
  const [start, setStart] = useState<string | null | undefined>(initial)
  const [value, setValue] = useState(initial ?? "")
  const [typed, setTyped] = useState(false)
  const closed = useRef(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const loading = start === undefined

  const close = (keyboard: boolean) => {
    if (closed.current) return
    closed.current = true
    onClose(keyboard)
  }

  // Read once, for the cell the field was opened on. The promise is kept for
  // StrictMode, which runs the effect twice.
  const first = useRef({ load, close })
  const reading = useRef<Promise<string | null> | undefined>(undefined)
  useEffect(() => {
    if (initial !== undefined) return
    let gone = false
    reading.current ??= first.current.load?.()
    void reading.current?.then((read) => {
      if (gone) return
      if (read === null) return first.current.close(true)
      setStart(read)
      setValue(read)
    })
    return () => {
      gone = true
    }
  }, [initial])

  // Focused from the start, so that Esc works while the value is read.
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
    field.current?.select()
  }, [loading])

  const commit = (keyboard: boolean) => {
    if (closed.current) return
    if (typed && start !== undefined) {
      const crlf = lineBreak(start ?? "") === "\r\n"
      onStage(crlf ? value.replace(/\n/g, "\r\n") : value, start)
    }
    close(keyboard)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      // Elsewhere these keys run the query.
      e.stopPropagation()
      // Picking a word of an input method is not the end of the edit.
      if (e.nativeEvent.isComposing || e.shiftKey || e.altKey) return
      e.preventDefault()
      if (!loading) commit(true)
    } else if (e.key === "Escape") {
      if (e.nativeEvent.isComposing) return
      e.stopPropagation()
      e.preventDefault()
      close(true)
    } else if (e.key === "Tab" && !loading) {
      e.preventDefault()
      commit(true)
      onTab(e.shiftKey ? -1 : 1)
    } else if (
      (e.metaKey || e.ctrlKey) &&
      e.key.toLowerCase() === "s" &&
      !loading
    ) {
      // Goes on to open the review, with this change in it.
      commit(true)
    }
  }

  // A date, a name: one line, as wide as its text. Only a long text, or one with
  // line breaks, gets a box that wraps and scrolls.
  const long = value.length > LINE || value.includes("\n")
  const lines = value.split("\n").length + Math.floor(value.length / LINE)
  return (
    <div className="flex items-start gap-1 py-0.5">
      <textarea
        ref={field}
        aria-label={label}
        aria-busy={loading}
        readOnly={loading}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        rows={long ? Math.min(Math.max(lines, 2), 8) : 1}
        wrap={long ? "soft" : "off"}
        // Room for the caret, the padding and the border.
        style={
          long ? undefined : { width: `calc(${value.length + 1}ch + 14px)` }
        }
        value={value}
        placeholder={start === null ? text.nullPlaceholder : placeholder}
        onChange={(e) => {
          setValue(e.target.value)
          setTyped(true)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          // Another window came to the front: the field is still open.
          if (document.hasFocus()) commit(false)
        }}
        className={`min-w-40 flex-none resize-none rounded-sm border border-ps-link bg-ps-bg px-1.5 py-0.5 text-left font-mono text-xs text-ps-text outline-none placeholder:text-ps-muted ${long ? "w-[480px]" : "overflow-hidden"}`}
      />
      {/* The field keeps the focus while they are pressed. */}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-6 flex-none gap-1 px-2 font-sans"
        disabled={loading}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => commit(true)}
      >
        {text.stage}
        <Kbd>↵</Kbd>
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={strings.sql.cancel}
        className="h-6 flex-none px-2 font-sans"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => close(true)}
      >
        <Kbd>esc</Kbd>
      </Button>
    </div>
  )
}
