import { useMemo } from "react"
import { Download } from "lucide-react"
import { useRegisterCommands } from "@/app/commands/use-register-commands"
import { useSlow } from "@/shared/hooks/use-slow"
import { size } from "@/shared/lib/files"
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
import { ProgressBar } from "@/shared/ui/progress-bar"
import { useTabsStore } from "../tabs-store"
import { exportShortcut } from "./export-dialog"
import {
  cancelExport,
  hideExport,
  showExport,
  useExportStore,
  type ExportJob,
} from "./export-store"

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
      <ProgressBar label={text.progress} percent={percent} />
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
