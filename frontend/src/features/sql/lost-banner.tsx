import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import type { TabRun } from "./session-store"

const text = strings.sql

// Shown at the top of a tab whose connection was lost. The editor text stays;
// Reconnect opens a new session once (no retries).
export function LostBanner({
  run,
  connectionName,
  onReconnect,
}: {
  run: TabRun
  connectionName: string | null
  onReconnect: () => void
}) {
  if (!run.lost) return null

  return (
    <div
      role="alert"
      className="flex flex-none items-center gap-3 border-b border-ps-err bg-ps-card px-4 py-2"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium text-ps-err">
          {connectionName
            ? `${text.lostTitle} to ${connectionName}`
            : text.lostTitle}
        </span>
        <span className="text-xs text-ps-muted">
          {run.lost.hadTx ? text.lostNoteTx : text.lostNoteNone}
        </span>
        {run.error && (
          <span className="truncate text-xs text-ps-muted">
            {run.error.message}
          </span>
        )}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={run.reconnecting}
        onClick={onReconnect}
      >
        {run.reconnecting ? text.reconnecting : text.reconnect}
      </Button>
    </div>
  )
}
