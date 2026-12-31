import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"

// The switch between the views of a result: Rows, Plan, Messages.
export function ResultTabs({
  tabs,
}: {
  tabs: { label: string; on: boolean; onSelect: () => void }[]
}) {
  return (
    <div
      role="group"
      aria-label={strings.sql.messagesLabel}
      className="inline-flex flex-none gap-0.5 rounded-lg border border-ps-line p-0.5 text-sm"
    >
      {tabs.map(({ label, on, onSelect }) => (
        <button
          key={label}
          type="button"
          aria-pressed={on}
          onClick={onSelect}
          className={cn(
            "rounded-md px-3 leading-6 text-ps-text2",
            on && "bg-ps-raise text-ps-text",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
