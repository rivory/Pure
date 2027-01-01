import type { ReactNode } from "react"
import { copy } from "@/shared/lib/copy"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"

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

// A choice of one in a few.
export function Segments<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: Record<T, string>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="grid justify-items-start gap-1.5">
      <span aria-hidden className="text-sm font-medium">
        {label}
      </span>
      <div
        role="group"
        aria-label={label}
        className="inline-flex gap-0.5 rounded-lg border border-ps-line p-0.5 text-sm"
      >
        {(Object.keys(options) as T[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={value === name}
            onClick={() => onChange(name)}
            className={cn(
              "rounded-md px-3 leading-6 text-ps-text2",
              value === name && "bg-ps-raise text-ps-text",
            )}
          >
            {options[name]}
          </button>
        ))}
      </div>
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
