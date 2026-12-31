import * as React from "react"
import { Slot } from "@radix-ui/react-slot"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"

// A right-click menu: the dropdown menu, opened where the pointer is. A target
// that wants no menu calls preventDefault on the event before it gets here.

const Menu = React.createContext<{
  at: { x: number; y: number } | null
  // What had the focus when the menu opened, to give it back.
  focused: HTMLElement | null
  open: (x: number, y: number) => void
  close: () => void
} | null>(null)

function useMenu() {
  const menu = React.useContext(Menu)
  if (!menu) throw new Error("used outside ContextMenu")
  return menu
}

function ContextMenu({ children }: { children: React.ReactNode }) {
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null)
  const [focused, setFocused] = React.useState<HTMLElement | null>(null)
  const value = React.useMemo(
    () => ({
      at,
      focused,
      open: (x: number, y: number) => {
        setFocused(document.activeElement as HTMLElement | null)
        setAt({ x, y })
      },
      close: () => setAt(null),
    }),
    [at, focused],
  )
  return <Menu.Provider value={value}>{children}</Menu.Provider>
}

// Wraps the one element that can be right-clicked.
function ContextMenuTrigger({ children }: { children: React.ReactElement }) {
  const { open } = useMenu()
  return (
    <Slot
      onContextMenu={(e: React.MouseEvent) => {
        if (e.defaultPrevented) return
        e.preventDefault()
        open(e.clientX, e.clientY)
      }}
    >
      {children}
    </Slot>
  )
}

// onClosed is called when the menu is gone and the focus is back: an item that
// opens a dialog waits for it.
function ContextMenuContent({
  children,
  onClosed,
}: {
  children: React.ReactNode
  onClosed?: () => void
}) {
  const { at, close, focused } = useMenu()
  if (!at) return null
  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          className="fixed size-0"
          style={{ left: at.x, top: at.y }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={0}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          focused?.focus()
          onClosed?.()
        }}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const ContextMenuItem = DropdownMenuItem

export { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger }
