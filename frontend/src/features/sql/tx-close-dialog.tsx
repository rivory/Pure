import { strings } from "@/shared/strings"
import { ConfirmDialog } from "@/shared/ui/confirm-dialog"

const text = strings.sql.txClose

// Asks before a tab with an open transaction is closed: closing rolls it back.
// `tabTitle` is the tab asked about; null keeps the dialog closed.
export function TxCloseDialog({
  tabTitle,
  onKeep,
  onRollback,
}: {
  tabTitle: string | null
  onKeep: () => void
  onRollback: () => void
}) {
  return (
    <ConfirmDialog
      open={tabTitle !== null}
      title={text.title}
      description={text.description(tabTitle ?? "")}
      cancel={text.keep}
      confirm={text.rollback}
      onCancel={onKeep}
      onConfirm={onRollback}
    />
  )
}
