import type { ComponentProps, ReactNode } from "react"
import { copy } from "@/shared/lib/copy"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Segments } from "@/shared/ui/segments"

// The part of the window that scrolls.
export function Body({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-6 pb-4">
      {children}
    </div>
  )
}

// The buttons under it: the first child is at the left.
export function Footer({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-none items-center gap-2 border-t border-ps-line px-6 py-3 [&>:first-child]:mr-auto">
      {children}
    </div>
  )
}

// A choice of one in a few, with its name over it.
export function Choice<T extends string>(
  props: ComponentProps<typeof Segments<T>>,
) {
  return (
    <div className="grid justify-items-start gap-1.5">
      <span aria-hidden className="text-sm font-medium">
        {props.label}
      </span>
      <Segments {...props} />
    </div>
  )
}

// A command to run in a terminal.
export function CommandLine({ command }: { command: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-ps-line bg-ps-bg py-1.5 pr-1.5 pl-3">
      <code className="min-w-0 flex-1 py-1 font-mono text-xs leading-5 break-all select-text">
        {command}
      </code>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => void copy(command, strings.dump.copiedCommand)}
      >
        {strings.dump.copyCommand}
      </Button>
    </div>
  )
}
