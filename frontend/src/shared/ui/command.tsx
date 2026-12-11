import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { Command as CommandPrimitive } from "cmdk"

import { cn } from "@/shared/lib/utils"
import { ignoreToaster } from "@/shared/lib/toaster"
import { DialogOverlay, DialogPortal } from "@/shared/ui/dialog"
import { Kbd } from "@/shared/ui/kbd"

const Command = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive>
>(({ className, ...props }, ref) => (
  <CommandPrimitive
    ref={ref}
    className={cn(
      "flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-ps-card text-body text-ps-text",
      className,
    )}
    {...props}
  />
))
Command.displayName = CommandPrimitive.displayName

// The command palette as a modal: Radix gives it the focus trap, Escape and the
// return of the focus, and cmdk gives it the list. The title and description
// are for screen readers only.
interface CommandDialogProps extends Omit<
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>,
  "title"
> {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
}

const CommandDialog = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  CommandDialogProps
>(
  (
    {
      open,
      onOpenChange,
      title,
      description,
      className,
      children,
      onInteractOutside,
      ...props
    },
    ref,
  ) => (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          ref={ref}
          className={cn(
            "fixed left-1/2 top-18 z-50 flex max-h-[min(460px,calc(100vh-88px))] w-[720px] max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-ps-line bg-ps-card text-ps-text shadow-ps data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
            className,
          )}
          {...props}
          onInteractOutside={ignoreToaster(onInteractOutside)}
        >
          <DialogPrimitive.Title className="sr-only">
            {title}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            {description}
          </DialogPrimitive.Description>
          {children}
        </DialogPrimitive.Content>
      </DialogPortal>
    </DialogPrimitive.Root>
  ),
)
CommandDialog.displayName = "CommandDialog"

// The text field. It has no focus ring of its own: it is the one thing in the
// palette that has the focus, and it shows a caret.
const CommandInput = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Input>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Input>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Input
    ref={ref}
    className={cn(
      "h-13 w-full flex-none border-b border-ps-line bg-transparent px-5 text-base text-ps-text outline-none placeholder:text-ps-muted focus-visible:outline-none",
      className,
    )}
    {...props}
  />
))
CommandInput.displayName = CommandPrimitive.Input.displayName

const CommandList = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.List>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.List
    ref={ref}
    className={cn(
      "min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-2 pt-1",
      className,
    )}
    {...props}
  />
))
CommandList.displayName = CommandPrimitive.List.displayName

const CommandEmpty = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Empty>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Empty>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Empty
    ref={ref}
    className={cn("px-3 py-3 text-ps-text2", className)}
    {...props}
  />
))
CommandEmpty.displayName = CommandPrimitive.Empty.displayName

const CommandGroup = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Group>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Group>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Group
    ref={ref}
    className={cn(
      "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-ps-muted",
      className,
    )}
    {...props}
  />
))
CommandGroup.displayName = CommandPrimitive.Group.displayName

// A row: 36 px high, the selected one on the raised surface. Its icon, title,
// note and keycap are laid out by the children (see CommandShortcut).
const CommandItem = React.forwardRef<
  React.ElementRef<typeof CommandPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof CommandPrimitive.Item>
>(({ className, ...props }, ref) => (
  <CommandPrimitive.Item
    ref={ref}
    className={cn(
      "flex h-9 w-full cursor-default select-none items-center gap-3 rounded-md px-3 text-ps-text transition-colors data-[selected=true]:bg-ps-raise data-[disabled=true]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ps-text2",
      className,
    )}
    {...props}
  />
))
CommandItem.displayName = CommandPrimitive.Item.displayName

const CommandShortcut = ({
  className,
  ...props
}: React.ComponentProps<typeof Kbd>) => (
  <Kbd className={cn("ml-auto shrink-0", className)} {...props} />
)
CommandShortcut.displayName = "CommandShortcut"

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
}
