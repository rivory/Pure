import type { ReactNode } from "react"
import { cn } from "@/shared/lib/utils"
import { Label } from "@/shared/ui/label"

// The dialogs put the label beside the field, in a four-column grid. The
// stacked layout (the first run) puts it above, so that two fields fit a row.
export type FormLayout = "dialog" | "stacked"

// A label, the field and its error.
export function Field({
  id,
  label,
  error,
  layout,
  className,
  children,
}: {
  id: string
  label: string
  error?: string
  layout: FormLayout
  className?: string
  children: ReactNode
}) {
  const message = error && (
    <p id={`${id}-error`} role="alert" className="text-sm text-ps-err">
      {error}
    </p>
  )
  if (layout === "stacked") {
    return (
      <div className={cn("grid content-start gap-1.5", className)}>
        <Label htmlFor={id}>{label}</Label>
        {children}
        {message}
      </div>
    )
  }
  return (
    <div className={cn("grid grid-cols-4 items-start gap-4", className)}>
      <Label htmlFor={id} className="pt-2 text-right">
        {label}
      </Label>
      <div className="col-span-3 grid gap-1">
        {children}
        {message}
      </div>
    </div>
  )
}
