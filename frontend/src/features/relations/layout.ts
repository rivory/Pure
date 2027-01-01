import type { GraphTable, Link } from "./graph"

// Where the tables of the map go, and the lines between them. A pure function
// of the links: the same links, in any order, give the same picture.
//
// A table stands to the right of those it points to. Tables are put in columns,
// ordered in them so that the lines stay short, and a line that passes a column
// has a track of its own between the tables, so it never crosses one. The lines
// to a table share their tracks.

// The map draws no more tables than this.
export const MAP_LIMIT = 40

const WIDTH = 176
const HEAD = 30
const ROW = 24
// Between two columns, and between two things in a column.
const GAP_X = 56
const GAP_Y = 20
// Around a group of linked tables. A line back to its own table needs it too.
const PAD = 28
// A column of a small group fits a window.
const COLUMN = 600
// How much wider than tall the picture should be.
const ASPECT = 1.35
const ROUNDS = 12
const MIN_ROWS = 4
const MAX_ROWS = 7

export interface CardRow {
  name: string
  type: string
  mark: "key" | "link" | ""
}

export interface Card {
  table: GraphTable
  x: number
  y: number
  width: number
  height: number
  rows: CardRow[]
  // How many columns are left out when some of them are links.
  more: number
}

export interface Line {
  link: Link
  // From the table that has the key to the one it points to.
  path: string
  // The part no other line shares, which takes the clicks.
  hit: string
  // Its length, about.
  length: number
  // The ends, and the side of the table they are on: -1 left, 1 right.
  start: { x: number; y: number; side: number }
  end: { x: number; y: number; side: number }
}

export interface MapLayout {
  width: number
  height: number
  cards: Card[]
  lines: Line[]
}

// A table or a track in a column. `left` and `right` are what it is joined to
// in the columns beside.
interface Item {
  table?: GraphTable
  column: number
  y: number
  height: number
  left: Item[]
  right: Item[]
  // For a track: how many lines use it.
  lines: number
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const byTable = (a: GraphTable, b: GraphTable) =>
  compare(a.label, b.label) || compare(a.id, b.id)

function put<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  let value = map.get(key)
  if (value === undefined) {
    value = make()
    map.set(key, value)
  }
  return value
}

// The columns a card shows: the key, those that link, then the first others.
function cardRows(table: GraphTable, links: readonly Link[]) {
  const key = new Set(table.key)
  const linking = new Set<string>()
  for (const link of links) {
    if (link.from === table) link.fromColumns.forEach((c) => linking.add(c))
    if (link.to === table && table.key.length === 0) {
      link.toColumns.forEach((c) => key.add(c))
    }
  }
  const rank = (name: string) => (key.has(name) ? 0 : linking.has(name) ? 1 : 2)
  const wanted = table.columns.filter((c) => rank(c.name) < 2).length
  const shown = Math.min(Math.max(wanted, MIN_ROWS), MAX_ROWS)

  const rows = [...table.columns]
    .sort((a, b) => rank(a.name) - rank(b.name))
    .slice(0, shown)
    .map((c): CardRow => ({
      name: c.name,
      type: c.type,
      mark: linking.has(c.name) ? "link" : key.has(c.name) ? "key" : "",
    }))
  return {
    rows,
    more: wanted > shown ? table.columns.length - rows.length : 0,
  }
}

const heightOf = (card: { rows: CardRow[]; more: number }) =>
  HEAD + (card.rows.length + (card.more > 0 ? 1 : 0)) * ROW + 2

// The tables in groups that no link joins, the largest first.
function groups(tables: GraphTable[], links: readonly Link[]): GraphTable[][] {
  const beside = new Map<string, GraphTable[]>()
  for (const { from, to } of links) {
    put(beside, from.id, () => []).push(to)
    put(beside, to.id, () => []).push(from)
  }
  const seen = new Set<string>()
  const found: GraphTable[][] = []
  for (const table of tables) {
    if (seen.has(table.id)) continue
    seen.add(table.id)
    const group = [table]
    for (const at of group) {
      for (const next of beside.get(at.id) ?? []) {
        if (seen.has(next.id)) continue
        seen.add(next.id)
        group.push(next)
      }
    }
    found.push(group.sort(byTable))
  }
  return found.sort((a, b) => b.length - a.length || byTable(a[0], b[0]))
}

// The column of each table. The links of a cycle that lead back are turned
// round, so that every other table can stand right of those it points to.
function columnsOf(
  group: GraphTable[],
  out: Map<string, GraphTable[]>,
  into: Map<string, GraphTable[]>,
  heights: Map<string, number>,
): Map<string, number> {
  const parents = new Map(group.map((t) => [t.id, new Set<string>()]))
  const children = new Map(group.map((t) => [t.id, new Set<string>()]))
  // Every table after those left of it.
  const order: string[] = []
  const state = new Map<string, "open" | "done">()
  const visit = (table: GraphTable) => {
    state.set(table.id, "open")
    for (const to of out.get(table.id) ?? []) {
      if (to.id === table.id) continue
      if (!state.has(to.id)) visit(to)
      const back = state.get(to.id) === "open"
      const [parent, child] = back ? [table.id, to.id] : [to.id, table.id]
      parents.get(child)!.add(parent)
      children.get(parent)!.add(child)
    }
    state.set(table.id, "done")
    order.push(table.id)
  }
  // From the tables nothing points to, then what is left: cycles.
  const pointedAt = (t: GraphTable) => (into.has(t.id) ? 1 : 0)
  for (const table of [...group].sort(
    (a, b) => pointedAt(a) - pointedAt(b) || byTable(a, b),
  )) {
    if (!state.has(table.id)) visit(table)
  }

  // Tall columns are split, for a picture about as wide as a window.
  let total = 0
  for (const table of group) total += heights.get(table.id)! + GAP_Y
  const most = Math.max(COLUMN, Math.sqrt((total * (WIDTH + GAP_X)) / ASPECT))
  const column = new Map<string, number>()
  const filled: number[] = []
  const place = (id: string, at: number) => {
    column.set(id, at)
    filled[at] = (filled[at] ?? 0) + heights.get(id)! + GAP_Y
  }
  const fits = (id: string, at: number) =>
    (filled[at] ?? 0) + heights.get(id)! <= most
  for (const id of order) {
    let at = 0
    for (const parent of parents.get(id)!) {
      at = Math.max(at, column.get(parent)! + 1)
    }
    while (!fits(id, at)) at++
    place(id, at)
  }

  // A table more tables point to than it points to goes next to them.
  for (const id of order.reverse()) {
    const right = children.get(id)!
    if (right.size <= parents.get(id)!.size) continue
    let at = Infinity
    for (const child of right) at = Math.min(at, column.get(child)! - 1)
    if (at > column.get(id)! && fits(id, at)) {
      filled[column.get(id)!] -= heights.get(id)! + GAP_Y
      place(id, at)
    }
  }
  return column
}

const middle = (item: Item) => item.y + item.height / 2

// Puts the things of a column as near as it can to where they want to be, in
// their order and without overlap (a regression over the free space).
function stack(items: Item[], wanted: number[]) {
  const blocks: { sum: number; count: number }[] = []
  const above: number[] = []
  let used = 0
  items.forEach((item, i) => {
    above.push(used)
    let block = { sum: wanted[i] - item.height / 2 - used, count: 1 }
    used += item.height + GAP_Y
    for (
      let last = blocks.at(-1);
      last && last.sum / last.count >= block.sum / block.count;
      last = blocks.at(-1)
    ) {
      block = { sum: last.sum + block.sum, count: last.count + block.count }
      blocks.pop()
    }
    blocks.push(block)
  })
  let i = 0
  for (const { sum, count } of blocks) {
    const free = Math.round(sum / count)
    for (let n = 0; n < count; n++, i++) items[i].y = free + above[i]
  }
}

type Place = { item: Item; at: number }

// Of things that want the same place, the tracks go in the middle. The tables
// that point to one table then stand above and below the line that passes them,
// and the columns do not lean.
function tracksInside(sorted: Place[]): Place[] {
  const result: Place[] = []
  for (let i = 0; i < sorted.length;) {
    let end = i
    while (end < sorted.length && sorted[end].at === sorted[i].at) end++
    const same = sorted.slice(i, end)
    const cards = same.filter((p) => p.item.table)
    const half = Math.floor(cards.length / 2)
    result.push(
      ...cards.slice(0, half),
      ...same.filter((p) => !p.item.table),
      ...cards.slice(half),
    )
    i = end
  }
  return result
}

// Orders the columns and sets every y: each column in turn follows the one
// before it, from the left then from the right. The round with the shortest
// lines is kept.
function arrange(columns: Item[][]) {
  for (const items of columns) {
    stack(
      items,
      items.map(() => 0),
    )
  }
  const pull = (items: Item[], beside: (item: Item) => Item[]) =>
    items.map((item) => {
      const near = beside(item)
      if (near.length === 0) return middle(item)
      let sum = 0
      for (const other of near) sum += middle(other)
      return sum / near.length
    })
  const measure = () => {
    let sum = 0
    for (const items of columns) {
      for (const item of items) {
        for (const other of item.right) {
          sum += Math.abs(middle(item) - middle(other))
        }
      }
    }
    return sum
  }

  let best = Infinity
  let kept: { item: Item; y: number }[][] = []
  for (let round = 0; round < ROUNDS; round++) {
    const right = round % 2 === 0
    for (let n = 1; n < columns.length; n++) {
      const items = columns[right ? n : columns.length - 1 - n]
      const wanted = pull(items, (item) => (right ? item.left : item.right))
      const order = tracksInside(
        items
          .map((item, i) => ({ item, at: wanted[i] }))
          .sort((a, b) => a.at - b.at),
      )
      order.forEach(({ item }, i) => (items[i] = item))
      stack(
        items,
        order.map((o) => o.at),
      )
    }
    const length = measure()
    if (length < best) {
      best = length
      kept = columns.map((items) => items.map((item) => ({ item, y: item.y })))
    }
  }
  kept.forEach((items, c) =>
    items.forEach(({ item, y }, i) => {
      item.y = y
      columns[c][i] = item
    }),
  )
  // Then between both sides, in the order they have.
  for (let round = 0; round < 4; round++) {
    for (const items of columns) {
      stack(
        items,
        pull(items, (item) => [...item.left, ...item.right]),
      )
    }
  }
}

type Point = { x: number; y: number }

// A curve that leaves and arrives level.
const curve = (from: Point, to: Point) => {
  const mid = Math.round((from.x + to.x) / 2)
  return `C${mid} ${from.y} ${mid} ${to.y} ${to.x} ${to.y}`
}
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

// One group, with its top left corner at 0, 0.
function layoutGroup(
  group: GraphTable[],
  links: Link[],
  out: Map<string, GraphTable[]>,
  into: Map<string, GraphTable[]>,
  shown: Map<string, { rows: CardRow[]; more: number }>,
): MapLayout {
  const heights = new Map(group.map((t) => [t.id, heightOf(shown.get(t.id)!)]))
  const column = columnsOf(group, out, into, heights)
  const columns: Item[][] = []
  const add = (at: number, height: number, table?: GraphTable) => {
    const item: Item = {
      table,
      column: at,
      y: 0,
      height,
      left: [],
      right: [],
      lines: 0,
    }
    for (let n = columns.length; n <= at; n++) columns.push([])
    columns[at].push(item)
    return item
  }
  const items = new Map(
    group.map((t) => [t.id, add(column.get(t.id)!, heights.get(t.id)!, t)]),
  )

  // The tracks of the lines. Those to the same table share them.
  const tracks = new Map<Item, Map<number, Item>>()
  const joined = new Map<Item, Set<Item>>()
  const join = (a: Item, b: Item) => {
    const [left, right] = a.column < b.column ? [a, b] : [b, a]
    const known = put(joined, left, () => new Set())
    if (known.has(right)) return
    known.add(right)
    left.right.push(right)
    right.left.push(left)
  }
  const routes = new Map<Link, Item[]>()
  for (const link of links) {
    const from = items.get(link.from.id)!
    const to = items.get(link.to.id)!
    if (from === to) continue
    const step = from.column < to.column ? 1 : -1
    const route: Item[] = []
    let last = from
    for (let at = from.column + step; at !== to.column; at += step) {
      const track = put(
        put(tracks, to, () => new Map()),
        at,
        () => add(at, 0),
      )
      track.lines++
      route.push(track)
      join(last, track)
      last = track
    }
    join(last, to)
    routes.set(link, route)
  }

  arrange(columns)

  let top = Infinity
  let bottom = 0
  for (const item of columns.flat()) top = Math.min(top, item.y)
  for (const item of columns.flat()) {
    item.y += PAD - top
    bottom = Math.max(bottom, item.y + item.height)
  }
  const xOf = (at: number) => PAD + at * (WIDTH + GAP_X)

  const cards = group.map((table): Card => {
    const item = items.get(table.id)!
    return {
      table,
      x: xOf(item.column),
      y: item.y,
      width: WIDTH,
      height: item.height,
      ...shown.get(table.id)!,
    }
  })

  // The middle of the row of a column. One that is not shown is on the last
  // row, which counts them, or on the name of the table.
  const rowY = (table: GraphTable, name: string) => {
    const { rows, more } = shown.get(table.id)!
    const row = rows.findIndex((r) => r.name === name)
    const y = items.get(table.id)!.y + 1
    if (row >= 0) return y + HEAD + row * ROW + ROW / 2
    return more > 0 ? y + HEAD + rows.length * ROW + ROW / 2 : y + HEAD / 2
  }
  // Lines that would start at the same place are set a little apart.
  const taken = new Map<string, number>()
  const apart = (x: number, y: number) => {
    const n = taken.get(`${x} ${y}`) ?? 0
    taken.set(`${x} ${y}`, n + 1)
    return y + [0, 5, -5, 9, -9][n % 5]
  }

  const lines = links.map((link): Line => {
    const from = items.get(link.from.id)!
    const to = items.get(link.to.id)!
    const route = routes.get(link)
    const side = route && to.column < from.column ? -1 : 1
    const sideX = (item: Item, at: number) =>
      xOf(item.column) + (at > 0 ? WIDTH : 0)

    const start = {
      x: sideX(from, side),
      y: rowY(link.from, link.fromColumns[0]),
      side,
    }
    start.y = apart(start.x, start.y)
    const endSide = route ? -side : side
    const end = {
      x: sideX(to, endSide),
      y: rowY(link.to, link.toColumns[0]),
      side: endSide,
    }

    // To itself: out of its right side and back in.
    if (!route) {
      if (Math.abs(end.y - start.y) < ROW / 2) end.y = to.y + 1 + HEAD / 2
      const far = start.x + 26
      const path = `M${start.x} ${start.y}C${far} ${start.y} ${far} ${end.y} ${end.x} ${end.y}`
      const length = Math.abs(start.y - end.y) + 40
      return { link, path, hit: path, length, start, end }
    }

    let path = `M${start.x} ${start.y}`
    let hit = ""
    let length = 0
    let at: Point = start
    for (const track of route) {
      const enter = { x: sideX(track, -side), y: track.y }
      const leave = { x: sideX(track, side), y: track.y }
      path += curve(at, enter)
      length += distance(at, enter) + WIDTH
      if (track.lines > 1) hit ||= path
      path += `L${leave.x} ${leave.y}`
      at = leave
    }
    path += curve(at, end)
    length += distance(at, end)
    return { link, path, hit: hit || path, length, start, end }
  })

  return {
    width: xOf(columns.length - 1) + WIDTH + PAD,
    height: bottom + PAD,
    cards,
    lines,
  }
}

const move = (path: string, dx: number, dy: number) =>
  path.replace(
    /(-?[\d.]+) (-?[\d.]+)/g,
    (_, x: string, y: string) => `${Number(x) + dx} ${Number(y) + dy}`,
  )

export function layoutMap(given: readonly Link[]): MapLayout {
  const links = [...given].sort((a, b) => compare(a.id, b.id))
  const byId = new Map<string, GraphTable>()
  const own = new Map<string, Link[]>()
  const out = new Map<string, GraphTable[]>()
  const into = new Map<string, GraphTable[]>()
  for (const link of links) {
    const { from, to } = link
    byId.set(from.id, from).set(to.id, to)
    put(own, from.id, () => []).push(link)
    if (from === to) continue
    put(own, to.id, () => []).push(link)
    put(out, from.id, () => []).push(to)
    put(into, to.id, () => []).push(from)
  }
  const tables = [...byId.values()].sort(byTable)
  const shown = new Map(tables.map((t) => [t.id, cardRows(t, own.get(t.id)!)]))

  const parts = groups(tables, links).map((group) =>
    layoutGroup(
      group,
      // The links of the group: each one once, from the table that has it.
      group.flatMap((t) => own.get(t.id)!.filter((l) => l.from === t)),
      out,
      into,
      shown,
    ),
  )

  // The groups go in rows, about as wide as the picture should be.
  let area = 0
  let widest = 0
  for (const part of parts) {
    area += part.width * part.height
    widest = Math.max(widest, part.width)
  }
  const limit = Math.max(widest, Math.sqrt(area * ASPECT))
  const all: MapLayout = { width: 0, height: 0, cards: [], lines: [] }
  let x = 0
  let y = 0
  let tallest = 0
  for (const part of parts) {
    if (x > 0 && x + part.width > limit) {
      x = 0
      y += tallest
      tallest = 0
    }
    for (const card of part.cards) {
      all.cards.push({ ...card, x: card.x + x, y: card.y + y })
    }
    for (const line of part.lines) {
      all.lines.push({
        ...line,
        path: move(line.path, x, y),
        hit: move(line.hit, x, y),
        start: { ...line.start, x: line.start.x + x, y: line.start.y + y },
        end: { ...line.end, x: line.end.x + x, y: line.end.y + y },
      })
    }
    x += part.width
    tallest = Math.max(tallest, part.height)
    all.width = Math.max(all.width, x)
  }
  all.height = y + tallest
  return all
}
