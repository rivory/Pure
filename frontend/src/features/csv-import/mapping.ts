import type { CsvTable } from "@/api"

// Which column of the table each column of the file goes into: "" for none.
export type Mapping = string[]

const plain = (name: string) => name.toLowerCase().replace(/[\s_]/g, "")

// By name, without regard to case, spaces and underscores, the same name first.
// A file without names goes by position.
export function autoMap(
  columns: readonly string[],
  header: boolean,
  table: CsvTable | undefined,
): Mapping {
  if (!table) return columns.map(() => "")
  if (!header) {
    return columns.map((_, i) => {
      const column = table.columns.at(i)
      return column && !column.excluded ? column.name : ""
    })
  }

  const mapping = columns.map(() => "")
  const free = new Set(
    table.columns.filter((c) => !c.excluded).map((c) => c.name),
  )
  const same = [
    (a: string, b: string) => a === b,
    (a: string, b: string) => plain(a) === plain(b),
  ]
  for (const fits of same) {
    columns.forEach((column, i) => {
      if (mapping[i]) return
      const name = [...free].find((candidate) => fits(candidate, column))
      if (!name) return
      mapping[i] = name
      free.delete(name)
    })
  }
  return mapping
}

// The choices by hand after this one. A column of the table takes one column of
// the file, so the one that had it is left out.
export function pick(
  picks: Record<number, string>,
  mapping: Mapping,
  index: number,
  name: string,
): Record<number, string> {
  const next = { ...picks, [index]: name }
  mapping.forEach((other, i) => {
    if (name && other === name && i !== index) next[i] = ""
  })
  return next
}

// What to say about a mapping before the import.
export function checkMapping(
  columns: readonly string[],
  header: boolean,
  table: CsvTable,
  mapping: Mapping,
) {
  const mapped = new Set(mapping.filter(Boolean))
  const inFile = new Set(header ? columns.map(plain) : [])
  const names = (of: CsvTable["columns"]) => of.map((c) => c.name)
  const writable = table.columns.filter((c) => !c.excluded)

  return {
    none: mapped.size === 0,
    required: names(
      table.columns.filter((c) => c.required && !mapped.has(c.name)),
    ),
    // Those the file has, which the user would look for.
    excluded: table.columns.filter(
      (c) => c.excluded && inFile.has(plain(c.name)),
    ),
    sequences: names(
      table.columns.filter((c) => c.sequence && mapped.has(c.name)),
    ),
    // They get their default.
    absent: names(writable.filter((c) => !c.required && !mapped.has(c.name))),
  }
}
