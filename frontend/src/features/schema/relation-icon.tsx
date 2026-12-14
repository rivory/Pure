import { Eye, Layers, Table2 } from "lucide-react"
import { cn } from "@/shared/lib/utils"

// Tells a view, which stores no rows, and a materialized one apart from a table.
export function RelationIcon({
  kind,
  className,
}: {
  kind: string
  className?: string
}) {
  const Icon = kind === "view" ? Eye : kind === "matview" ? Layers : Table2

  return (
    <Icon
      aria-hidden="true"
      data-kind={kind}
      className={cn(
        "size-3.5 flex-none",
        kind === "view" || kind === "matview"
          ? "text-ps-link"
          : "text-ps-muted",
        className,
      )}
    />
  )
}
