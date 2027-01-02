import { useMemo, type ReactNode, type Ref } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { csvImport, toAppError, type CsvTarget } from "@/api"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnections } from "@/features/connections/queries"
import { useSnapshotFor } from "@/features/schema/queries"
import { useSlow } from "@/shared/hooks/use-slow"
import { size } from "@/shared/lib/files"
import { queryKeys } from "@/shared/lib/query-keys"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Combobox } from "@/shared/ui/combobox"
import {
  chooseFile,
  closeImport,
  setImportOptions,
  setImportTable,
  setPicks,
  startImport,
  useImportStore,
} from "./import-store"
import { autoMap, checkMapping, pick } from "./mapping"
import { PreviewGrid } from "./preview-grid"
import { findTables, importTables, useShownTable } from "./use-shown-table"

const text = strings.csvImport

type Tone = "error" | "warning" | "note"

const tones: Record<Tone, string> = {
  error: "text-ps-err",
  warning: "text-ps-warn",
  note: "text-ps-muted",
}

function OptionSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: Record<T, string>
  onChange: (value: T) => void
}) {
  return (
    <label className="grid gap-1 text-xs text-ps-text2">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="h-8 rounded-md border border-ps-line bg-ps-bg px-2 text-sm text-ps-text"
      >
        {(Object.keys(options) as T[]).map((key) => (
          <option key={key} value={key}>
            {options[key]}
          </option>
        ))}
      </select>
    </label>
  )
}

// The file and how it is read, the table, where each column goes, and what there
// is to know before the import.
export function ImportForm({ first }: { first: Ref<HTMLInputElement> }) {
  const { source, file, options, picks, job, choosing } = useImportStore()
  const chosen = useImportStore((s) => s.table)
  const shown = useShownTable(source)
  const name = chosen ?? shown
  const { data: connections } = useConnections()
  const { data: snapshot } = useSnapshotFor(
    source?.connectionId ?? null,
    source?.database ?? "",
  )
  const tables = useMemo(() => importTables(snapshot), [snapshot])

  const preview = useQuery({
    queryKey: queryKeys.csvPreview(file?.token ?? "", options ?? {}),
    queryFn: () => csvImport.preview(file?.token ?? "", options!),
    enabled: file !== null && options !== null,
    // The old rows stay until the new ones are here, so nothing jumps.
    placeholderData: keepPreviousData,
    gcTime: 0,
    meta: { silent: true },
  })
  const target: CsvTarget | null =
    source && name
      ? {
          connectionUuid: source.connectionId,
          database: source.database,
          ...name,
        }
      : null
  const table = useQuery({
    queryKey: queryKeys.csvTable(target ?? {}),
    queryFn: () => csvImport.table(target!),
    enabled: target !== null,
    gcTime: 0,
    meta: { silent: true },
  })
  // A short wait says nothing.
  const reading = useSlow(target !== null && table.isPending)

  if (!file || !options || !source) return null

  const columns = preview.data?.columns ?? []
  const usable = table.data && !table.data.refusal ? table.data : undefined
  const mapping = autoMap(columns, options.header, usable).map(
    (auto, i) => picks[i] ?? auto,
  )
  const connection = connections?.find(
    (c) => connectionKey(c) === source.connectionId,
  )

  const messages: { tone: Tone; message: string }[] = []
  const say = (tone: Tone, message: string) => messages.push({ tone, message })
  if (preview.error) say("error", toAppError(preview.error).message)
  else if (preview.data?.problem)
    say("error", text.laterProblem(preview.data.problem))
  else if (preview.data?.rows.length === 0) say("error", text.noRows)
  if (!name) say("note", text.chooseTable)
  else if (reading) say("note", text.readingTable)
  if (table.error) say("error", toAppError(table.error).message)
  if (table.data?.refusal) say("error", table.data.refusal)
  if (usable && columns.length > 0) {
    const check = checkMapping(columns, options.header, usable, mapping)
    const triggers = usable.triggers
    if (check.none) say("error", text.noneMapped)
    else if (check.required.length > 0) {
      const names = text.list(check.required)
      // One can add the value, so the server has the last word.
      if (triggers.length > 0) say("warning", text.requiredTrigger(names))
      else say("error", text.required(names))
    }
    if (check.sequences.length > 0)
      say("warning", text.sequences(text.list(check.sequences)))
    if (triggers.length > 0) say("warning", text.triggers(text.list(triggers)))
    for (const c of check.excluded)
      say("note", text.excluded(c.name, c.excluded ?? ""))
    if (!check.none && check.absent.length > 0)
      say("note", text.absent(text.list(check.absent)))
  }
  const ready =
    usable !== undefined &&
    preview.isSuccess &&
    !preview.isPlaceholderData &&
    job === null &&
    !messages.some((m) => m.tone === "error")

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto border-t border-ps-line px-6 py-4 *:flex-none">
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 truncate text-sm" title={file.name}>
            {file.name} <span className="text-ps-muted">{size(file.size)}</span>
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={choosing}
            onClick={() => void chooseFile()}
          >
            {text.otherFile}
          </Button>
        </div>
        <div className="grid grid-cols-[1fr_1fr_1.5fr] gap-3">
          <OptionSelect
            label={text.separator}
            value={options.separator}
            options={text.separators}
            onChange={(separator) => setImportOptions({ separator })}
          />
          <OptionSelect
            label={text.encoding}
            value={options.encoding}
            options={text.encodings}
            onChange={(encoding) => setImportOptions({ encoding })}
          />
          <OptionSelect
            label={text.nullAs}
            value={options.null}
            options={text.nulls}
            onChange={(value) => setImportOptions({ null: value })}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-ps-accent"
            checked={options.header}
            onChange={(e) => setImportOptions({ header: e.target.checked })}
          />
          {text.header}
        </label>
        <div className="grid grid-cols-2 items-end gap-3">
          <div className="text-sm">
            <Combobox
              label={text.table}
              source={tables}
              find={findTables}
              value={name ? `${name.schema}.${name.table}` : ""}
              placeholder={text.tablePlaceholder}
              none={() => text.tableNone}
              more={text.tableMore}
              input={first}
              className="bg-ps-bg text-ps-text"
              onPick={(t) => setImportTable(t.schema, t.table)}
            />
          </div>
          <p
            className={cn(
              "truncate text-sm leading-8",
              connection?.production ? "text-ps-warn" : "text-ps-muted",
            )}
          >
            {text.where(
              snapshot?.database || source.database || "",
              connection?.name ?? "",
            )}
          </p>
        </div>
        <div className="h-44 !flex-1 !basis-44">
          {preview.data && !preview.error && (
            <PreviewGrid
              preview={preview.data}
              table={usable}
              mapping={mapping}
              onPick={(i, column) => setPicks(pick(picks, mapping, i, column))}
            />
          )}
        </div>
        <Messages>
          {messages.map(({ tone, message }) => (
            <li key={message} className={tones[tone]}>
              {message}
            </li>
          ))}
        </Messages>
      </div>
      <div className="flex flex-none justify-end gap-2 border-t border-ps-line px-6 py-3">
        <Button
          type="button"
          variant="ghost"
          className="mr-auto"
          onClick={closeImport}
        >
          {text.cancel}
        </Button>
        <Button
          type="button"
          disabled={!ready}
          onClick={() => target && void startImport(target, mapping)}
        >
          {job ? text.starting : text.start}
        </Button>
      </div>
    </>
  )
}

function Messages({ children }: { children: ReactNode }) {
  return (
    <ul aria-live="polite" className="grid gap-1.5 text-sm">
      {children}
    </ul>
  )
}
