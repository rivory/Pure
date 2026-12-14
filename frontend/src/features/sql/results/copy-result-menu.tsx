import { clipboard, query, toAppError, type ResultSet } from "@/api"
import { useSnapshotFor } from "@/features/schema/queries"
import { strings } from "@/shared/strings"
import { toastFailure, toastInfo, toastSuccess } from "@/shared/toast"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { useSessionStore } from "../session-store"
import { useTabsStore } from "../tabs-store"
import { selectedCount, type Span } from "./selection"
import { sourceTable } from "./source-table"

const text = strings.sql

const FORMATS = ["csv", "json", "insert"] as const

export type CopyFormat = (typeof FORMATS)[number] | "tsv"

// Puts rows of a result set on the clipboard, those of the spans or all that are
// kept, in the order they are shown in.
export function useCopyRows(tabId: string, set: ResultSet) {
  const connectionKey = useSessionStore(
    (s) => s.runs[tabId]?.connectionKey ?? null,
  )
  const sort = useSessionStore((s) => s.runs[tabId]?.sort[set.id])
  const database = useTabsStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    return tab?.kind === "query" ? tab.database : ""
  })
  const { data: snapshot } = useSnapshotFor(connectionKey, database)

  return async (format: CopyFormat, spans: Span[]) => {
    try {
      const copied = await query.copyResult(
        set.id,
        format,
        sourceTable(snapshot, set.columns),
        sort?.column ?? -1,
        sort?.desc ?? false,
        spans,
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
}

// Copies the rows selected, or every row kept of a result set, not only the page
// on screen.
export function CopyResultMenu({
  tabId,
  set,
}: {
  tabId: string
  set: ResultSet
}) {
  const copyRows = useCopyRows(tabId, set)
  const selection = useSessionStore((s) => s.runs[tabId]?.selection[set.id])

  const formats = (spans: Span[]) =>
    FORMATS.map((format) => (
      <DropdownMenuItem
        key={format}
        onSelect={() => void copyRows(format, spans)}
      >
        {text.copyAs[format]}
      </DropdownMenuItem>
    ))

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
        {selection ? (
          <>
            <DropdownMenuGroup
              aria-label={text.copySelection(selectedCount(selection))}
            >
              <DropdownMenuLabel>
                {text.copySelection(selectedCount(selection))}
              </DropdownMenuLabel>
              {formats(selection.spans)}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup aria-label={text.copyWhole}>
              <DropdownMenuLabel>{text.copyWhole}</DropdownMenuLabel>
              {formats([])}
            </DropdownMenuGroup>
          </>
        ) : (
          formats([])
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
