import { useMemo, useState } from "react"
import { toAppError } from "@/api"
import { useSnapshotFor } from "@/features/schema/queries"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { setDraft, useDumpStore, type DumpTarget } from "./dump-store"

const text = strings.dump

// A database can have thousands of tables: the filter finds the rest.
const SHOWN = 200

interface Item {
  // Tells it apart from the others.
  key: string
  label: string
  note?: string
}

export function SchemaPicker({ target }: { target: DumpTarget }) {
  const snapshot = useSnapshotFor(target.connectionId, target.database)
  const schemas = useDumpStore((s) => s.draft.schemas)
  const items = useMemo(
    () =>
      snapshot.data?.schemas
        .filter((s) => !s.system)
        .map((s): Item => ({
          key: s.name,
          label: s.name,
          note: text.tableCount(
            s.relations.filter((r) => isTable(r.kind)).length,
          ),
        })),
    [snapshot.data],
  )

  return (
    <Picker
      label={text.filter.schemas}
      items={items}
      error={snapshot.error}
      chosen={schemas}
      onChange={(schemas) => setDraft({ schemas })}
    />
  )
}

const isTable = (kind: string) => kind === "table" || kind === "partitioned"

const tableKey = (t: { schema: string; name: string }) =>
  JSON.stringify([t.schema, t.name])

// The partitions are not in the list: they come with their table.
export function TablePicker({ target }: { target: DumpTarget }) {
  const snapshot = useSnapshotFor(target.connectionId, target.database)
  const tables = useDumpStore((s) => s.draft.tables)
  const items = useMemo(() => {
    const all = snapshot.data?.schemas.filter((s) => !s.system)
    const partitions = new Map<string, number>()
    for (const { relations } of all ?? []) {
      for (const { parent, parentSchema } of relations) {
        if (!parent) continue
        const key = tableKey({ schema: parentSchema ?? "", name: parent })
        partitions.set(key, (partitions.get(key) ?? 0) + 1)
      }
    }
    return all?.flatMap((s) =>
      s.relations
        .filter((r) => isTable(r.kind) && !r.parent)
        .map((r): Item => {
          const key = tableKey({ schema: s.name, name: r.name })
          const count = partitions.get(key)
          return {
            key,
            label: `${s.name}.${r.name}`,
            note: count ? text.partitions(count) : undefined,
          }
        }),
    )
  }, [snapshot.data])

  return (
    <Picker
      label={text.filter.tables}
      items={items}
      error={snapshot.error}
      chosen={useMemo(() => tables.map(tableKey), [tables])}
      onChange={(keys) =>
        setDraft({
          tables: keys.map((key) => {
            const [schema, name] = JSON.parse(key) as [string, string]
            return { schema, name }
          }),
        })
      }
    />
  )
}

function Picker({
  label,
  items,
  error,
  chosen,
  onChange,
}: {
  label: string
  // Undefined until they are read.
  items: Item[] | undefined
  error: unknown
  chosen: string[]
  onChange: (keys: string[]) => void
}) {
  const [filter, setFilter] = useState("")
  const needle = filter.trim().toLowerCase()
  const found = (items ?? []).filter((i) =>
    i.label.toLowerCase().includes(needle),
  )
  const picked = new Set(chosen)

  function toggle(key: string) {
    onChange(
      picked.has(key) ? chosen.filter((k) => k !== key) : [...chosen, key],
    )
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <Input
          aria-label={label}
          placeholder={label}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          // It would begin the dump.
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          className="w-56"
        />
        <span
          role="status"
          className="ml-auto text-xs text-ps-muted tabular-nums"
        >
          {text.selected(chosen.length)}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={found.length === 0}
          onClick={() =>
            onChange([...new Set([...chosen, ...found.map((i) => i.key)])])
          }
        >
          {text.selectAll}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={chosen.length === 0}
          onClick={() => onChange([])}
        >
          {text.clear}
        </Button>
      </div>
      <div
        role="group"
        aria-label={label}
        className="h-40 overflow-y-auto rounded-lg border border-ps-line p-1 text-sm"
      >
        {error ? (
          <p role="alert" className="p-2 break-words text-ps-err">
            {toAppError(error).message}
          </p>
        ) : !items || found.length === 0 ? (
          <p className="p-2 text-ps-muted">
            {items ? text.noMatch : text.reading}
          </p>
        ) : (
          found.slice(0, SHOWN).map(({ key, label, note }) => (
            <label
              key={key}
              className="flex h-7 items-center gap-2 rounded-md px-2 hover:bg-ps-raise"
            >
              <input
                type="checkbox"
                className="size-4 flex-none accent-ps-accent"
                checked={picked.has(key)}
                onChange={() => toggle(key)}
              />
              <span className="min-w-0 truncate" title={label}>
                {label}
              </span>
              {note && (
                <span className="ml-auto flex-none text-xs text-ps-muted">
                  {note}
                </span>
              )}
            </label>
          ))
        )}
        {found.length > SHOWN && (
          <p className="px-2 py-1 text-xs text-ps-muted">
            {text.more(found.length - SHOWN)}
          </p>
        )}
      </div>
    </div>
  )
}
