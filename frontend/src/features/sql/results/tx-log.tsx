import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { StatementList } from "./statement-list"
import type { TxLogEntry } from "../session-store"

const reveal = (row: HTMLTableRowElement | null) =>
  row?.scrollIntoView({ block: "nearest" })

// Everything run in the open transaction, so that it can be read before Commit.
// It scrolls on its own and stays at what was added last.
export function TxLog({
  entries,
  dropped,
  fill,
}: {
  entries: TxLogEntry[]
  // How many of the first ones are no longer listed.
  dropped: number
  // Down to the bottom of the result area, or the upper part of it.
  fill: boolean
}) {
  return (
    <section
      aria-label={strings.sql.txLog}
      className={cn(
        "overflow-auto",
        fill
          ? "min-h-0 flex-1 border-t border-ps-line"
          : "max-h-[40%] flex-none border-b border-ps-line",
      )}
    >
      {dropped > 0 && (
        <p className="px-4 py-1 text-xs text-ps-muted">
          {strings.sql.txLogDropped(dropped)}
        </p>
      )}
      <StatementList
        rows={entries.map((e, i) => ({ ...e, n: dropped + i + 1 }))}
        lastRef={reveal}
      />
    </section>
  )
}
