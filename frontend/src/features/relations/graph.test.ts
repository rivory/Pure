import { describe, expect, it } from "vitest"
import type { Snapshot } from "@/api"
import {
  buildGraph,
  findTables,
  hasRelations,
  joinSql,
  mostLinked,
  neighbours,
  tableId,
} from "./graph"
import { makeKey, makeLinked } from "./test-data"

const tables = (...names: string[]) => names.map((name) => ({ name }))
const publicTables = (...names: string[]) => [
  { name: "public", tables: tables(...names) },
]
const id = (name: string) => tableId("public", name)

const names = (snapshot: Snapshot, table: string) => {
  const { out, into } = neighbours(buildGraph(snapshot), id(table))
  return {
    out: out.map((l) => l.to.label),
    into: into.map((l) => l.from.label),
  }
}

describe("buildGraph", () => {
  it("keeps what a table points to apart from what points to it", () => {
    const snapshot = makeLinked(publicTables("users", "orders", "items"), [
      makeKey("orders.user_id > users.id"),
      makeKey("items.order_id > orders.id"),
    ])

    expect(names(snapshot, "orders")).toEqual({
      out: ["users"],
      into: ["items"],
    })
  })

  it("lists a table that points to itself on both sides", () => {
    const snapshot = makeLinked(publicTables("staff"), [
      makeKey("staff.boss_id > staff.id"),
    ])

    expect(names(snapshot, "staff")).toEqual({
      out: ["staff"],
      into: ["staff"],
    })
    expect(buildGraph(snapshot).links).toHaveLength(1)
  })

  it("keeps two keys between the same tables, and two on the same column", () => {
    const { links } = buildGraph(
      makeLinked(publicTables("users", "orders"), [
        makeKey("orders.buyer > users.id"),
        makeKey("orders.seller > users.id"),
        makeKey("orders.seller > users.id", { name: "again" }),
      ]),
    )

    expect(new Set(links.map((l) => l.id)).size).toBe(3)
  })

  it("takes tables that point to each other", () => {
    const snapshot = makeLinked(publicTables("a", "b"), [
      makeKey("a.b_id > b.id"),
      makeKey("b.a_id > a.id"),
    ])

    expect(names(snapshot, "a")).toEqual({ out: ["b"], into: ["b"] })
  })

  it("leaves out inherited keys, system schemas and tables it cannot see", () => {
    const { links, tables: found } = buildGraph(
      makeLinked(
        [
          { name: "public", tables: tables("events", "users") },
          { name: "pg_catalog", system: true, tables: tables("pg_class") },
        ],
        [
          makeKey("events.user_id > users.id", { inherited: true }),
          makeKey("events.class > pg_catalog/pg_class.oid"),
          makeKey("events.gone > hidden/secret.id"),
        ],
      ),
    )

    expect(links).toEqual([])
    expect([...found.keys()]).toEqual([id("events"), id("users")])
  })

  it("names the schema only when several have tables", () => {
    const keys = [makeKey("sales/orders.user_id > users.id")]
    const several = buildGraph(
      makeLinked(
        [
          { name: "public", tables: tables("users", "orders") },
          { name: "sales", tables: tables("orders") },
        ],
        keys,
      ),
    )
    const [link] = several.links

    expect([link.from.label, link.to.label]).toEqual([
      "sales.orders",
      "public.users",
    ])
    expect(neighbours(several, id("orders")).out).toEqual([])
    const one = buildGraph(
      makeLinked([...publicTables("users"), { name: "empty" }], []),
    )
    expect(one.tables.get(id("users"))?.label).toBe("users")
  })

  it("builds 180 tables and 1,000 links quickly", () => {
    const all = Array.from({ length: 180 }, (_, i) => `t${i}`)
    const snapshot = makeLinked(
      publicTables(...all),
      Array.from({ length: 1000 }, (_, i) =>
        makeKey(`t${i % 180}.c${i} > t${(i * 7) % 180}.id`),
      ),
    )

    const start = performance.now()
    const graph = buildGraph(snapshot)
    const took = performance.now() - start

    expect(graph.links).toHaveLength(1000)
    // A few ms by itself; the room is for a busy machine.
    expect(took).toBeLessThan(200)
  })
})

describe("mostLinked", () => {
  it("is the table with the most links, or none without foreign keys", () => {
    const schemas = publicTables("a", "b", "c")

    expect(
      mostLinked(
        buildGraph(
          makeLinked(schemas, [makeKey("a.c > c.id"), makeKey("b.c > c.id")]),
        ),
      )?.name,
    ).toBe("c")
    expect(mostLinked(buildGraph(makeLinked(schemas, [])))).toBeUndefined()
  })
})

describe("findTables", () => {
  it("puts the names that start with the text first, and leaves partitions out", () => {
    const snapshot = makeLinked(publicTables("events", "events_1", "old"), [])
    const rel = snapshot.schemas[0].relations[1]
    rel.parent = "events"
    rel.parentSchema = "public"
    const graph = buildGraph(
      makeLinked(publicTables("reorders", "orders", "users"), []),
    )

    expect(findTables(graph, "ord").map((t) => t.name)).toEqual([
      "orders",
      "reorders",
    ])
    expect(findTables(buildGraph(snapshot), "").map((t) => t.name)).toEqual([
      "events",
      "old",
    ])
  })
})

describe("hasRelations", () => {
  it("is for the tables of the schemas that are not system ones", () => {
    const snapshot = makeLinked(
      [...publicTables("a"), { name: "pg_catalog", system: true }],
      [],
    )

    expect(hasRelations(snapshot, "public", "partitioned")).toBe(true)
    expect(hasRelations(snapshot, "public", "view")).toBe(false)
    expect(hasRelations(snapshot, "pg_catalog", "table")).toBe(false)
    expect(hasRelations(undefined, "public", "table")).toBe(false)
  })
})

describe("joinSql", () => {
  const sql = (schemas: string[], key: ReturnType<typeof makeKey>) => {
    const { links } = buildGraph(
      makeLinked(
        schemas.map((name) => ({
          name,
          tables: tables(key.fromTable, key.toTable),
        })),
        [key],
      ),
    )
    return joinSql(links[0])
  }

  it("joins the two tables on the key", () => {
    expect(sql(["public"], makeKey("orders.user_id > users.id"))).toBe(
      [
        "SELECT *",
        "FROM public.orders",
        "JOIN public.users",
        "  ON users.id = orders.user_id;",
      ].join("\n"),
    )
  })

  it("joins every column of a composite key, and quotes the names", () => {
    expect(
      sql(
        ["My Shop"],
        makeKey("My Shop/Order.country,city > My Shop/place.country,City"),
      ),
    ).toBe(
      [
        "SELECT *",
        'FROM "My Shop"."Order"',
        'JOIN "My Shop".place',
        '  ON place.country = "Order".country',
        '  AND place."City" = "Order".city;',
      ].join("\n"),
    )
  })

  it("gives aliases to a table that points to itself", () => {
    expect(sql(["public"], makeKey("staff.boss_id > staff.id"))).toBe(
      [
        "SELECT *",
        "FROM public.staff AS child",
        "JOIN public.staff AS parent",
        "  ON parent.id = child.boss_id;",
      ].join("\n"),
    )
  })

  it("and to two tables of the same name in two schemas", () => {
    expect(sql(["a", "b"], makeKey("a/users.id > b/users.id"))).toContain(
      "JOIN b.users AS parent\n  ON parent.id = child.id;",
    )
  })
})
