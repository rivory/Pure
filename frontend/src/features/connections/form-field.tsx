import type { ReactNode } from "react"
import { cn } from "@/shared/lib/utils"
import { Label } from "@/shared/ui/label"

// A label, the field under it, and its error.
export function Field({
  id,
  label,
  error,
  className,
  children,
}: {
  id: string
  label: string
  error?: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-ps-err">
          {error}
        </p>
      )}
    </div>
  )
}
