import { clipboard, query, toAppError, type ResultSet } from "@/api"
import { useSnapshotFor } from "@/features/schema/queries"
import { strings } from "@/shared/strings"
import { toastFailure, toastInfo, toastSuccess } from "@/shared/toast"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { useSessionStore } from "../session-store"
import { useTabsStore } from "../tabs-store"
import { sourceTable } from "./source-table"

const text = strings.sql

const FORMATS = ["csv", "json", "insert"] as const

// Copies every row kept of a result set, not only the page on screen, in the
// order it is shown in.
export function CopyResultMenu({
  tabId,
  set,
}: {
  tabId: string
  set: ResultSet
}) {
  const connectionKey = useSessionStore(
    (s) => s.runs[tabId]?.connectionKey ?? null,
  )
  const sort = useSessionStore((s) => s.runs[tabId]?.sort[set.id])
  const database = useTabsStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    return tab?.kind === "query" ? tab.database : ""
  })
  const { data: snapshot } = useSnapshotFor(connectionKey, database)

  const copyAs = async (format: (typeof FORMATS)[number]) => {
    try {
      const copied = await query.copyResult(
        set.id,
        format,
        sourceTable(snapshot, set.columns),
        sort?.column ?? -1,
        sort?.desc ?? false,
      )
      await clipboard.setText(copied.text)
      toastSuccess(text.copiedResult(copied.rows, text.copyAs[format]))
      if (copied.cut > 0) toastInfo(text.copiedCut(copied.cut))
    } catch (e) {
      const error = toAppError(e)
      toastFailure(
        text.copyFailed,
        error.code === "NOT_FOUND" ? text.evicted : error.message,
      )
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="h-7 flex-none px-2 text-xs"
        >
          {text.copyResult}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {FORMATS.map((format) => (
          <DropdownMenuItem key={format} onSelect={() => void copyAs(format)}>
            {text.copyAs[format]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
