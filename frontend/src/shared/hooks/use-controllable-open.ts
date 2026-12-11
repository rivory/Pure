import { useState } from "react"

// The open state of a dialog that its parent may control. With `open` given,
// the parent owns the state and hears every change through `onOpenChange`;
// without it, the dialog keeps the state itself, as it always did.
export function useControllableOpen(
  open: boolean | undefined,
  onOpenChange: ((open: boolean) => void) | undefined,
): [boolean, (open: boolean) => void] {
  const [innerOpen, setInnerOpen] = useState(false)

  if (open === undefined) return [innerOpen, setInnerOpen]
  return [open, (next) => onOpenChange?.(next)]
}
