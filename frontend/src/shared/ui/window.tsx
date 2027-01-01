import type { ComponentProps, ReactNode } from "react"
import { strings } from "@/shared/strings"
import { cn } from "@/shared/lib/utils"
import { Button } from "./button"
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./dialog"
import { Kbd } from "./kbd"

// A dialog with a title bar, and a height that does not follow its content: the
// children share the rest of it, and scroll on their own.
export function WindowContent({
  title,
  description,
  // Off for a window whose footer has a Cancel button.
  closable = true,
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof DialogContent>, "title"> & {
  title: string
  // For screen readers.
  description: string
  closable?: boolean
  children: ReactNode
}) {
  return (
    <DialogContent
      hideClose
      className={cn(
        "flex max-h-[calc(100svh-2rem)] flex-col gap-0 overflow-hidden p-0",
        className,
      )}
      {...props}
    >
      <div className="flex min-h-15 flex-none items-center gap-4 px-6 pt-4 pb-3">
        <DialogTitle className="min-w-0 flex-1 truncate">{title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        {closable && (
          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="font-normal text-ps-text2"
            >
              {strings.common.close}
              <Kbd aria-hidden>esc</Kbd>
            </Button>
          </DialogClose>
        )}
      </div>
      {children}
    </DialogContent>
  )
}

// A row of the list at the left of a window.
export function WindowNavItem({
  current,
  className,
  ...props
}: ComponentProps<"button"> & { current: boolean }) {
  return (
    <button
      type="button"
      aria-current={current || undefined}
      className={cn(
        "flex h-8 w-full flex-none items-center gap-2 rounded-md px-3 text-left text-sm outline-none transition-colors hover:bg-ps-raise focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ps-link aria-[current]:bg-ps-raise",
        className,
      )}
      {...props}
    />
  )
}
