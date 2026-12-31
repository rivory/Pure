import { useCallback, useMemo, useState, type FormEvent } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Download } from "lucide-react"
import { query, toAppError, type ExportSpec, type ResultSet } from "@/api"
import type { Shortcut } from "@/app/commands/registry"
import { formatShortcut } from "@/app/commands/shortcut"
import { useRegisterCommands } from "@/app/commands/use-register-commands"
import { queryKeys } from "@/shared/lib/query-keys"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { useSessionStore, useTabRun } from "../session-store"
import { useTabsStore } from "../tabs-store"
import {
  setExportOptions,
  showExport,
  startExport,
  useExportStore,
} from "./export-store"
import { selectedCount } from "./selection"
import { bareName } from "./source-table"
import { countRows, useStagedStore } from "./staged-store"
import { useSourceTable } from "./use-source-table"

const text = strings.export

const FORMATS = ["csv", "json", "insert"] as const

export const exportShortcut: Shortcut = { key: "e" }

type Rows = "selected" | "loaded" | "all"

// Opens the export dialog for the result on screen, or shows the export that is
// going on: there is one at a time.
export function ExportButton({
  tabId,
  set,
}: {
  tabId: string
  set: ResultSet
}) {
  const [open, setOpen] = useState(false)
  const busy = useExportStore((s) => s.job !== null)

  const start = useCallback(() => {
    if (useExportStore.getState().job) showExport()
    else setOpen(true)
  }, [])
  useRegisterCommands(
    useMemo(
      () => [
        {
          id: "sql.export",
          group: "tabs" as const,
          title: strings.commands.exportResult.title,
          keywords: strings.commands.exportResult.keywords,
          icon: Download,
          shortcut: exportShortcut,
          // Then "Show the export" has the key (see export-progress.tsx).
          enabled: () => useExportStore.getState().job === null,
          run: start,
        },
      ],
      [start],
    ),
  )

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        className="h-7 flex-none px-2 text-xs"
        title={text.hint(formatShortcut(exportShortcut))}
        onClick={start}
      >
        {busy ? text.buttonBusy : text.button}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="sm:max-w-[560px]"
          aria-describedby={undefined}
        >
          <ExportForm tabId={tabId} set={set} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  )
}

function ExportForm({
  tabId,
  set,
  onClose,
}: {
  tabId: string
  set: ResultSet
  onClose: () => void
}) {
  const { sessionId, txStatus, sort: sorts } = useTabRun(tabId)
  const selection = useSessionStore((s) => s.runs[tabId]?.selection[set.id])
  const tabTitle = useTabsStore(
    (s) => s.tabs.find((t) => t.id === tabId)?.title ?? "",
  )
  const table = useSourceTable(tabId, set)
  const { format, header, nullWord } = useExportStore((s) => s.options)
  const saving = useExportStore((s) => s.saving)
  const staged = countRows(useStagedStore((s) => s.sets[set.id]?.rows))
  const [rows, setRows] = useState<Rows>(selection ? "selected" : "loaded")

  const sort = sorts[set.id]
  // What Go checks again when it runs the query.
  const canRunAgain =
    set.rerunnable && txStatus === "idle" && sessionId !== null
  const choices: { value: Rows; label: string }[] = [
    ...(selection
      ? [
          {
            value: "selected" as const,
            label: text.rowsSelected(selectedCount(selection)),
          },
        ]
      : []),
    { value: "loaded", label: text.rowsLoaded(set.rowCount) },
    ...(canRunAgain ? [{ value: "all" as const, label: text.rowsAll }] : []),
  ]

  const spec: ExportSpec = {
    resultId: set.id,
    format,
    table,
    column: sort?.column ?? -1,
    desc: sort?.desc ?? false,
    spans: rows === "selected" && selection ? selection.spans : [],
    allRows: rows === "all",
    header,
    nullWord,
  }
  const preview = useQuery({
    queryKey: queryKeys.exportPreview(spec),
    queryFn: () => query.exportPreview(spec),
    // The old lines stay until the new ones are here, so nothing jumps.
    placeholderData: keepPreviousData,
    gcTime: 0,
    meta: { silent: true },
  })

  async function submit(event: FormEvent) {
    event.preventDefault()
    const name = bareName(table) || tabTitle
    if (await startExport(tabId, spec, name)) onClose()
  }

  return (
    <form onSubmit={submit} className="grid min-w-0 gap-4">
      <DialogHeader>
        <DialogTitle>
          {rows === "all"
            ? text.titleAll
            : text.title(
                rows === "selected" ? selectedCount(selection) : set.rowCount,
              )}
        </DialogTitle>
      </DialogHeader>

      <div
        role="group"
        aria-label={text.format}
        className="inline-flex gap-0.5 justify-self-start rounded-lg border border-ps-line p-0.5 text-sm"
      >
        {FORMATS.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={format === name}
            onClick={() => setExportOptions({ format: name })}
            className={cn(
              "rounded-md px-3 leading-6 text-ps-text2",
              format === name && "bg-ps-raise text-ps-text",
            )}
          >
            {text.formats[name]}
          </button>
        ))}
      </div>

      {preview.error ? (
        <p role="alert" className="h-24 text-sm text-ps-err">
          {toAppError(preview.error).message}
        </p>
      ) : (
        <pre
          aria-label={text.preview}
          tabIndex={0}
          className="h-24 overflow-auto rounded-lg border border-ps-line bg-ps-bg p-3 font-mono text-xs"
        >
          {preview.data}
        </pre>
      )}

      {choices.length > 1 && (
        <fieldset className="grid gap-2 text-sm">
          <legend className="sr-only">{text.rows}</legend>
          {choices.map(({ value, label }) => (
            <label key={value} className="flex items-center gap-2">
              <input
                type="radio"
                name="export-rows"
                className="size-4 accent-ps-accent"
                checked={rows === value}
                onChange={() => setRows(value)}
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      {set.truncated && !canRunAgain && (
        <p className="text-sm text-ps-warn">
          {set.rerunnable && txStatus !== "idle"
            ? text.onlyLoadedTx
            : text.onlyLoaded}
        </p>
      )}

      {staged > 0 && (
        <p className="text-sm text-ps-warn">{text.stagedLeftOut(staged)}</p>
      )}

      {format === "csv" && (
        <>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-ps-accent"
              checked={header}
              onChange={(e) => setExportOptions({ header: e.target.checked })}
            />
            {text.header}
          </label>
          <label className="flex items-center gap-2 text-sm">
            {text.nullAs}
            <select
              value={nullWord ? "word" : "empty"}
              onChange={(e) =>
                setExportOptions({ nullWord: e.target.value === "word" })
              }
              className="h-8 rounded-md border border-ps-line bg-ps-bg px-2"
            >
              <option value="empty">{text.nullEmpty}</option>
              <option value="word">{text.nullWord}</option>
            </select>
          </label>
        </>
      )}

      <DialogFooter className="gap-2 sm:gap-0">
        <Button
          type="button"
          variant="ghost"
          className="sm:mr-auto"
          onClick={onClose}
        >
          {text.cancel}
        </Button>
        <Button type="submit" disabled={saving || preview.isError}>
          {text.save}
        </Button>
      </DialogFooter>
    </form>
  )
}
