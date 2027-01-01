import { describe, expect, it } from "vitest"
import { buildGraph, type Link } from "./graph"
import { layoutMap, type Card, type MapLayout } from "./layout"
import { makeKey, makeLinked, makeSchema } from "./test-data"

// The links of tables that have the columns their keys need.
function linksOf(...keys: string[]): Link[] {
  const all = keys.map((k) => makeKey(k))
  const names = [...new Set(all.flatMap((k) => [k.fromTable, k.toTable]))]
  const columns = (table: string) => [
    "id",
    ...new Set(
      all.filter((k) => k.fromTable === table).flatMap((k) => k.fromColumns),
    ),
  ]
  return [
    ...buildGraph(
      makeLinked(
        [
          {
            name: "public",
            tables: names.map((name) => ({ name, columns: columns(name) })),
          },
        ],
        all,
      ),
    ).links,
  ]
}

const generated = (tables: number, seed?: number) =>
  buildGraph(makeSchema(tables, seed)).links

const card = (map: MapLayout, name: string) =>
  map.cards.find((c) => c.table.name === name)!

const overlap = (a: Card, b: Card) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height

// Points on a line: its corners, and some on each curve.
function points(path: string): [number, number][] {
  const found: [number, number][] = []
  let at: [number, number] = [0, 0]
  for (const [, kind, numbers] of path.matchAll(/([MCL])([^MCL]+)/g)) {
    const n = numbers.trim().split(/\s+/).map(Number)
    const end: [number, number] = [n.at(-2)!, n.at(-1)!]
    for (let i = 1; i <= 20; i++) {
      const t = i / 20
      const mix = (d: 0 | 1) =>
        kind === "C"
          ? (1 - t) ** 3 * at[d] +
            3 * (1 - t) ** 2 * t * n[d] +
            3 * (1 - t) * t ** 2 * n[2 + d] +
            t ** 3 * end[d]
          : at[d] + (end[d] - at[d]) * t
      if (kind !== "M") found.push([mix(0), mix(1)])
    }
    at = end
  }
  return found
}

function expectClean(map: MapLayout) {
  for (const [i, a] of map.cards.entries()) {
    expect(a.x).toBeGreaterThanOrEqual(0)
    expect(a.y).toBeGreaterThanOrEqual(0)
    expect(a.x + a.width).toBeLessThanOrEqual(map.width)
    expect(a.y + a.height).toBeLessThanOrEqual(map.height)
    for (const b of map.cards.slice(i + 1)) {
      expect(overlap(a, b), `${a.table.name} on ${b.table.name}`).toBe(false)
    }
  }
  for (const line of map.lines) {
    for (const [x, y] of points(line.path)) {
      const under = map.cards.find(
        (c) =>
          x > c.x + 1 &&
          x < c.x + c.width - 1 &&
          y > c.y + 1 &&
          y < c.y + c.height - 1,
      )
      expect(under?.table.name, line.link.id).toBeUndefined()
      expect(x).toBeLessThanOrEqual(map.width)
    }
  }
}

describe("layoutMap", () => {
  it("gives the same picture for the same links, in any order", () => {
    const links = generated(40)
    const map = layoutMap(links)

    expect(layoutMap([...links])).toEqual(map)
    expect(layoutMap([...links].reverse())).toEqual(map)
    expect(layoutMap(generated(40))).toEqual(map)
  })

  it("puts a table to the right of those it points to", () => {
    const map = layoutMap(
      linksOf("orders.user_id > users.id", "items.order_id > orders.id"),
    )

    expect(card(map, "users").x).toBeLessThan(card(map, "orders").x)
    expect(card(map, "orders").x).toBeLessThan(card(map, "items").x)
    expectClean(map)
  })

  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    "has no table on another and no line under a table (%i)",
    (seed) => {
      const links = generated(40, seed)
      const map = layoutMap(links)

      expect(map.lines).toHaveLength(links.length)
      expectClean(map)
    },
  )

  it("draws cycles, with every link in its own direction", () => {
    const map = layoutMap(
      linksOf("a.b_id > b.id", "b.c_id > c.id", "c.a_id > a.id"),
    )

    expect(map.cards).toHaveLength(3)
    expect(map.lines).toHaveLength(3)
    for (const { link, start, end } of map.lines) {
      const from = card(map, link.from.name)
      const to = card(map, link.to.name)
      expect(start.x).toBe(start.side < 0 ? from.x : from.x + from.width)
      expect(end.x).toBe(end.side < 0 ? to.x : to.x + to.width)
      expect(end.side).toBe(-start.side)
    }
    expectClean(map)
  })

  it("draws two tables that point to each other", () => {
    const map = layoutMap(
      linksOf("users.team_id > teams.id", "teams.owner_id > users.id"),
    )

    expect(map.lines).toHaveLength(2)
    expect(map.lines[0].path).not.toBe(map.lines[1].path)
    expectClean(map)
  })

  it("draws a link of a table to itself beside the table", () => {
    const map = layoutMap(linksOf("staff.boss_id > staff.id"))

    expect(map.cards).toHaveLength(1)
    expect(map.lines[0].start.side).toBe(1)
    expectClean(map)
  })

  it("keeps several links between two tables apart", () => {
    const map = layoutMap(
      linksOf(
        "orders.buyer_id > users.id",
        "orders.seller_id > users.id",
        "orders.agent_id > users.id",
      ),
    )

    expect(new Set(map.lines.map((l) => l.hit)).size).toBe(3)
  })

  it("keeps two keys on one column apart", () => {
    const [link] = linksOf("orders.user_id > users.id")
    const map = layoutMap([link, { ...link, id: `${link.id}2`, name: "again" }])

    expect(new Set(map.lines.map((l) => l.hit)).size).toBe(2)
  })

  it("draws groups that no link joins side by side", () => {
    const map = layoutMap(
      linksOf(
        "a.b_id > b.id",
        "c.d_id > d.id",
        "e.f_id > f.id",
        "g.g_id > g.id",
      ),
    )

    expect(map.cards).toHaveLength(7)
    expectClean(map)
  })

  it("splits the many tables that point to one into columns", () => {
    const map = layoutMap(
      linksOf(
        ...Array.from({ length: 39 }, (_, i) => `t${i}.user_id > users.id`),
      ),
    )

    expect(map.height).toBeLessThan(1200)
    expect(map.width / map.height).toBeGreaterThan(1)
    expect(map.width / map.height).toBeLessThan(2.5)
    // Each has a part of its own to click.
    expect(new Set(map.lines.map((l) => l.hit)).size).toBe(39)
    expectClean(map)
  })

  it("shows the key and the linked columns first, and counts what is left", () => {
    const [link] = linksOf("orders.user_id > users.id")
    const column = (name: string) => ({ name, type: "int4" })
    link.from.columns = ["note", "a", "b", "c", "user_id", "id"].map(
      column,
    ) as typeof link.from.columns
    link.from.key = ["id"]

    const { rows, more } = card(layoutMap([link]), "orders")
    expect(rows.map((r) => `${r.name} ${r.mark}`.trim())).toEqual([
      "id key",
      "user_id link",
      "note",
      "a",
    ])
    expect(more).toBe(0)

    const many = card(
      layoutMap(
        linksOf(
          ...Array.from({ length: 12 }, (_, i) => `wide.c${i} > t${i}.id`),
        ),
      ),
      "wide",
    )
    expect(many.rows).toHaveLength(7)
    expect(many.more).toBe(6)
  })

  it("is empty without links", () => {
    expect(layoutMap([])).toEqual({ width: 0, height: 0, cards: [], lines: [] })
  })

  // The map draws 40 at most. The bounds are loose, for a busy computer.
  it("is quick at 40 tables, and ends at 2,000", () => {
    const time = (tables: number) => {
      const links = generated(tables)
      const start = performance.now()
      layoutMap(links)
      return performance.now() - start
    }

    expect(time(40)).toBeLessThan(200)
    expect(time(2000)).toBeLessThan(5000)
  })
})
