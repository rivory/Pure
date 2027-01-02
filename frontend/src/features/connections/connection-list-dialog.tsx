import { useRef, useState, type JSX, type KeyboardEvent } from "react"
import type { model } from "@/api"
import { useControllableOpen } from "@/shared/hooks/use-controllable-open"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Dialog, DialogTrigger } from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { WindowContent, WindowNavItem } from "@/shared/ui/window"
import { ConnectionAddDialog } from "./connection-add-dialog"
import { ConnectionDeleteDialog } from "./connection-delete-dialog"
import { ConnectionDetails } from "./connection-details"
import { connectionKey } from "./connection-key"
import { environment, environments } from "./environment"
import { noConnections, useConnections } from "./queries"
import { useConnectionStore } from "./store"

const text = strings.connections.list

// The connections: a list, and what the one picked in it is. It keeps its own
// open state unless `open` is given (the palette opens it from the UI store).
export function ConnectionListDialog({
  dialogTrigger,
  open: openProp,
  onOpenChange,
}: {
  dialogTrigger: JSX.Element
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [open, setOpen] = useControllableOpen(openProp, onOpenChange)
  const search = useRef<HTMLInputElement>(null)
  // Where the focus was: not always on the trigger, see connection-switcher.tsx.
  const opener = useRef<Element | null>(null)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{dialogTrigger}</DialogTrigger>
      <WindowContent
        title={strings.connections.title}
        description={text.description}
        className="h-[520px] sm:max-w-[760px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          opener.current = document.activeElement
          search.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          const from = opener.current
          if (!(from instanceof HTMLElement) || from === document.body) return
          if (!from.isConnected) return
          event.preventDefault()
          from.focus()
        }}
      >
        <ConnectionList searchRef={search} onClose={() => setOpen(false)} />
      </WindowContent>
    </Dialog>
  )
}

// Mounted when the window opens, so that it starts on the connection in use.
function ConnectionList({
  searchRef,
  onClose,
}: {
  searchRef: React.RefObject<HTMLInputElement | null>
  onClose: () => void
}) {
  const { data } = useConnections()
  const connections = data ?? noConnections
  const activeKey = useConnectionStore((s) => s.activeKey)
  const activatedKey = useConnectionStore((s) => s.activatedKey)
  const open = useConnectionStore((s) => s.open)
  const [picked, setPicked] = useState(activeKey)
  const [needle, setNeedle] = useState("")
  const [deleting, setDeleting] = useState<model.Connection | null>(null)
  const list = useRef<HTMLDivElement>(null)

  const q = needle.trim().toLowerCase()
  const groups = environments.map((name) => ({
    name,
    members: connections.filter(
      (c) =>
        environment(c) === name &&
        [c.name, c.host, c.database].some((v) => v.toLowerCase().includes(q)),
    ),
  }))
  const shown = groups.flatMap((g) => g.members)
  const byKey = (key: string | null) =>
    shown.find((c) => connectionKey(c) === key)
  const current = byKey(picked) ?? byKey(activeKey) ?? shown.at(0)

  // The same path as the switcher: the app activates the selected connection.
  const connect = (c: model.Connection) => {
    open(connectionKey(c))
    onClose()
  }

  // In the search box and in the list: the arrows pick, Enter connects.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!current) return
    if (e.key === "Enter") {
      e.preventDefault()
      connect(current)
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      const by = e.key === "ArrowDown" ? 1 : -1
      const at = Math.min(
        Math.max(shown.indexOf(current) + by, 0),
        shown.length - 1,
      )
      setPicked(connectionKey(shown[at]))
      const row = list.current?.querySelectorAll("button")[at]
      row?.scrollIntoView?.({ block: "nearest" })
      if (e.target !== searchRef.current) row?.focus()
    }
  }

  return (
    <div className="flex min-h-0 flex-1 border-t border-ps-line">
      <div className="flex w-66 flex-none flex-col gap-2 border-r border-ps-line p-3">
        <Input
          ref={searchRef}
          value={needle}
          onChange={(e) => setNeedle(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label={text.search}
          placeholder={text.search}
        />
        <div
          ref={list}
          className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto"
          onKeyDown={onKeyDown}
        >
          {groups.map(
            ({ name, members }) =>
              members.length > 0 && (
                <div
                  key={name}
                  role="group"
                  aria-label={text.groups[name]}
                  className="flex flex-col gap-1"
                >
                  <p className="px-3 pt-2 pb-1 text-xs text-ps-muted">
                    {text.groups[name]}
                  </p>
                  {members.map((c) => (
                    <WindowNavItem
                      key={connectionKey(c)}
                      current={c === current}
                      className="h-9"
                      onClick={() => setPicked(connectionKey(c))}
                      onDoubleClick={() => connect(c)}
                    >
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      {connectionKey(c) === activatedKey &&
                        activatedKey === activeKey && (
                          <span className="flex-none text-xs text-ps-ok">
                            {text.connected}
                          </span>
                        )}
                    </WindowNavItem>
                  ))}
                </div>
              ),
          )}
          {shown.length === 0 && connections.length > 0 && (
            <p role="status" className="px-3 py-2 text-sm text-ps-muted">
              {text.noMatch}
            </p>
          )}
        </div>
        <ConnectionAddDialog
          dialogTrigger={
            <Button type="button" variant="outline">
              {strings.connections.newConnection}
            </Button>
          }
        />
      </div>
      {current ? (
        <ConnectionDetails
          key={connectionKey(current)}
          connection={current}
          onConnect={() => connect(current)}
          onDuplicated={(copy) => {
            setNeedle("")
            setPicked(connectionKey(copy))
          }}
          onDelete={() => setDeleting(current)}
        />
      ) : (
        <p className="flex-1 px-6 py-5 text-sm text-ps-text2">
          {connections.length === 0 && text.empty}
        </p>
      )}
      <ConnectionDeleteDialog
        connection={deleting}
        onClose={() => setDeleting(null)}
      />
    </div>
  )
}
