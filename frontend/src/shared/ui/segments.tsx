import { cn } from "@/shared/lib/utils"

// A choice of one in a few, in a row.
export function Segments<T extends string>({
  label,
  options,
  value,
  className = "text-sm",
  onChange,
}: {
  label: string
  options: Partial<Record<T, string>>
  value: T
  // The size of the text.
  className?: string
  onChange: (value: T) => void
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex flex-none gap-0.5 justify-self-start rounded-lg border border-ps-line p-0.5",
        className,
      )}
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
  )
}
