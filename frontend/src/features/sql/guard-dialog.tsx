import { strings } from "@/shared/strings"
import { ConfirmDialog } from "@/shared/ui/confirm-dialog"

const text = strings.sql

// Asks before a script that changes data in bulk (UPDATE or DELETE without
// WHERE, TRUNCATE, DROP) runs. The server refused it with CONFIRM_REQUIRED and
// said why, one line per statement. `detail` is those lines; null keeps the
// dialog closed. It also asks before a write runs to be measured, which is then
// rolled back.
export function GuardDialog({
  detail,
  production,
  analyze,
  onCancel,
  onRun,
}: {
  detail: string | null
  // The connection is marked as production.
  production: boolean
  analyze: boolean
  onCancel: () => void
  onRun: () => void
}) {
  const { confirmTitle, confirmProductionTitle, confirmBody, confirmRun } =
    analyze ? text.plan : text

  return (
    <ConfirmDialog
      open={detail !== null}
      title={production ? confirmProductionTitle : confirmTitle}
      description={confirmBody}
      cancel={text.confirmCancel}
      confirm={confirmRun}
      onCancel={onCancel}
      onConfirm={onRun}
    >
      {detail && (
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-lg border border-ps-line bg-ps-bg px-4 py-3 font-mono text-sm text-ps-text">
          {detail}
        </pre>
      )}
    </ConfirmDialog>
  )
}
