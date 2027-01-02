// How far something is. Null when nobody knows: the bar only moves.
export function ProgressBar({
  label,
  percent,
}: {
  label: string
  percent: number | null
}) {
  if (percent === null)
    return (
      <div
        role="progressbar"
        aria-label={label}
        className="ps-prog h-2 rounded"
      />
    )
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="h-2 overflow-hidden rounded bg-ps-raise"
    >
      <div className="h-full bg-ps-accent" style={{ width: `${percent}%` }} />
    </div>
  )
}
