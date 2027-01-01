import { useMemo } from "react"
import { Download } from "lucide-react"
import { useRegisterCommands } from "@/app/commands/use-register-commands"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { useTabsStore } from "../tabs-store"
import { exportShortcut } from "./export-dialog"
import {
  cancelExport,
  hideExport,
  showExport,
  useExportStore,
  type ExportJob,
} from "./export-store"
import { size } from "./format-cell"
import { useSlow } from "./result-view"

const text = strings.export

// The export going on. It shows only when it takes a while, and closing it hides
// it: the file is still written. The Export button or its key brings it back.
export function ExportProgressDialog() {
  const job = useExportStore((s) => s.job)
  const slow = useSlow(job !== null)
  const active = job !== null

  useRegisterCommands(
    useMemo(
      () =>
        active
          ? [
              {
                id: "sql.exportProgress",
                group: "tabs" as const,
                title: strings.commands.exportProgress.title,
                keywords: strings.commands.exportProgress.keywords,
                icon: Download,
                shortcut: exportShortcut,
                run: showExport,
              },
            ]
          : [],
      [active],
    ),
  )

  return (
    <Dialog
      open={slow && job !== null && !job.hidden}
      onOpenChange={(open) => {
        if (!open) hideExport()
      }}
    >
      <DialogContent className="sm:max-w-[480px]">
        {job && <Progress job={job} />}
      </DialogContent>
    </Dialog>
  )
}

function Progress({ job }: { job: ExportJob }) {
  const { rows, total, bytes } = job.progress
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const tabTitle = useTabsStore(
    (s) => s.tabs.find((t) => t.id === job.tabId)?.title ?? "",
  )
  const busy = !job.allRows
    ? text.keepWorking
    : job.tabId === activeTabId
      ? text.tabBusy
      : text.otherTabBusy(tabTitle)
  const percent = total > 0 ? Math.floor((rows / total) * 100) : null

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {total > 0 ? text.writingTitle(total) : text.writingAll}
        </DialogTitle>
        <DialogDescription className="break-words">
          {text.writing(job.file, job.folder)}
        </DialogDescription>
      </DialogHeader>
      {percent === null ? (
        <div
          role="progressbar"
          aria-label={text.progress}
          className="ps-prog h-2 rounded"
        />
      ) : (
        <div
          role="progressbar"
          aria-label={text.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-2 overflow-hidden rounded bg-ps-raise"
        >
          <div
            className="h-full bg-ps-accent"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
      <p className="text-sm text-ps-muted tabular-nums">
        {text.written(rows, total, size(bytes))} {busy}
      </p>
      <DialogFooter className="gap-2 sm:gap-0">
        <Button
          type="button"
          variant="ghost"
          className="sm:mr-auto"
          onClick={hideExport}
        >
          {text.hide}
        </Button>
        <Button
          type="button"
          className="bg-ps-warn text-ps-onwarn hover:bg-ps-warn/90"
          disabled={job.cancelling}
          onClick={() => void cancelExport()}
        >
          {job.cancelling ? text.stopping : text.stop}
        </Button>
      </DialogFooter>
    </>
  )
}
