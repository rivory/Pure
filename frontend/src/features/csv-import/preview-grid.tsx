import type { CsvPreview, CsvTable } from "@/api"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import type { Mapping } from "./mapping"

const text = strings.csvImport

// The first rows of the file, with where each column goes above its values.
export function PreviewGrid({
  preview,
  table,
  mapping,
  onPick,
}: {
  preview: CsvPreview
  // What can be written, or nothing while no table is chosen.
  table: CsvTable | undefined
  mapping: Mapping
  onPick: (index: number, name: string) => void
}) {
  return (
    <div
      role="region"
      aria-label={text.preview}
      tabIndex={0}
      className="h-full overflow-auto rounded-lg border border-ps-line bg-ps-bg"
    >
      <table className="border-separate border-spacing-0 text-xs">
        <thead className="sticky top-0 z-10 bg-ps-card">
          <tr>
            {preview.columns.map((name, i) => (
              <th
                key={i}
                scope="col"
                className="max-w-60 min-w-40 border-r border-b border-ps-line p-2 text-left font-normal last:border-r-0"
              >
                <span
                  title={name}
                  className={cn(
                    "mb-1.5 block truncate font-mono",
                    mapping[i] ? "text-ps-text" : "text-ps-muted",
                  )}
                >
                  {name}
                </span>
                <select
                  aria-label={text.goesInto(name)}
                  value={mapping[i] ?? ""}
                  disabled={!table}
                  onChange={(e) => onPick(i, e.target.value)}
                  className={cn(
                    "h-7 w-full rounded-md border border-ps-line bg-ps-bg px-1.5 disabled:opacity-50",
                    !mapping[i] && "text-ps-muted",
                  )}
                >
                  <option value="">{text.skip}</option>
                  {table?.columns.map((c) => (
                    <option
                      key={c.name}
                      value={c.name}
                      disabled={!!c.excluded}
                      title={c.excluded}
                    >
                      {c.name} ({c.type})
                    </option>
                  ))}
                </select>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="font-mono">
          {preview.rows.map((row, r) => (
            <tr key={r}>
              {row.map((value, i) => (
                <td
                  key={i}
                  title={value ?? undefined}
                  className={cn(
                    "max-w-60 truncate border-r border-b border-ps-line px-2 py-1 last:border-r-0",
                    (value === null || value === "" || !mapping[i]) &&
                      "text-ps-muted",
                  )}
                >
                  {value === null ? text.null : value === "" ? "''" : value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
