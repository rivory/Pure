// The rows selected in a result, as a table of macOS does it. Rows are numbered
// by their place in the order on screen, over the whole result and not the page,
// so a selection lasts across pages.

export interface Span {
  from: number
  // Included.
  to: number
}

export interface Selection {
  // In order, and neither overlapping nor touching.
  spans: Span[]
  // Where a range made with Shift starts, and the row last gone to.
  anchor: number
  lead: number
}

const span = (a: number, b: number): Span => ({
  from: Math.min(a, b),
  to: Math.max(a, b),
})

function add(spans: Span[], added: Span): Span[] {
  const out: Span[] = []
  for (const s of [...spans, added].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1]
    if (last && s.from <= last.to + 1) {
      out[out.length - 1] = { from: last.from, to: Math.max(last.to, s.to) }
    } else out.push(s)
  }
  return out
}

function remove(spans: Span[], gone: Span): Span[] {
  return spans.flatMap((s) => {
    if (s.to < gone.from || s.from > gone.to) return [s]
    const rest: Span[] = []
    if (s.from < gone.from) rest.push({ from: s.from, to: gone.from - 1 })
    if (s.to > gone.to) rest.push({ from: gone.to + 1, to: s.to })
    return rest
  })
}

export const isSelected = (selection: Selection | undefined, row: number) =>
  !!selection?.spans.some((s) => row >= s.from && row <= s.to)

export const selectedCount = (selection: Selection | undefined) =>
  selection?.spans.reduce((n, s) => n + s.to - s.from + 1, 0) ?? 0

// A click: that row and no other.
export const only = (row: number): Selection => ({
  spans: [{ from: row, to: row }],
  anchor: row,
  lead: row,
})

// Shift+click: the range from the anchor, in place of the one made before.
// Rows picked elsewhere stay.
export function extend(selection: Selection | undefined, row: number) {
  if (!selection) return only(row)
  const { anchor, lead, spans } = selection
  return {
    spans: add(remove(spans, span(anchor, lead)), span(anchor, row)),
    anchor,
    lead: row,
  }
}

// Cmd+Shift+click: the range from the anchor, added.
export function addRange(selection: Selection | undefined, row: number) {
  if (!selection) return only(row)
  const { anchor, spans } = selection
  return { spans: add(spans, span(anchor, row)), anchor, lead: row }
}

// Cmd+click: the row is added or taken away. Null when nothing is left.
export function toggle(
  selection: Selection | undefined,
  row: number,
): Selection | null {
  if (!selection) return only(row)
  const one = { from: row, to: row }
  const spans = isSelected(selection, row)
    ? remove(selection.spans, one)
    : add(selection.spans, one)
  return spans.length ? { spans, anchor: row, lead: row } : null
}

// These rows, in order, and the first is the one last gone to.
export const picked = (rows: number[]): Selection => ({
  spans: rows.reduce<Span[]>(
    (spans, row) => add(spans, { from: row, to: row }),
    [],
  ),
  anchor: rows[0],
  lead: rows[0],
})

export const all = (total: number, lead = 0): Selection => ({
  spans: [{ from: 0, to: total - 1 }],
  anchor: 0,
  lead,
})
