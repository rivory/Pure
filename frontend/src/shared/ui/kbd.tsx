import * as React from "react"

import { cn } from "@/shared/lib/utils"

// A keycap: the text of a shortcut in a small outlined box.
const Kbd = React.forwardRef<HTMLElement, React.ComponentProps<"kbd">>(
  ({ className, ...props }, ref) => (
    <kbd
      ref={ref}
      className={cn(
        "rounded-sm border border-ps-line px-1 font-mono text-xs leading-4 text-ps-text2",
        className,
      )}
      {...props}
    />
  ),
)
Kbd.displayName = "Kbd"

export { Kbd }
