import { describe, expect, it } from "vitest"
import type { Relation, SchemaNode, Snapshot } from "@/api"
import {
  browseSql,
  flattenTree,
  hasNoRelations,
  quoteIdent,
  relationNames,
  schemaId,
  relationId,
  type TreeOptions,
} from "./tree-rows"

function rel(name: string, over: Partial<Relation> = {}): Relation {
  return {
    name,
    kind: "table",
    parentSchema: "",
    parent: "",
    rows: null,
    canSelect: true,
    columns: [{ name: "id", type: "integer", notNull: true }],
    constraints: [
      {
        name: `${name}_pkey`,
        kind: "primary",
        columns: ["id"],
        definition: "PRIMARY KEY (id)",
      },
    ],
    indexes: [],
    ...over,
  } as Relation
}

function schemaNode(
  name: string,
  relations: Relation[],
  system = false,
): SchemaNode {
  return { name, system, relations } as SchemaNode
}

function snap(...schemas: SchemaNode[]): Snapshot {
  return {
    database: "app",
    readAt: "",
    schemas,
    foreignKeys: [],
  } as unknown as Snapshot
}

const options = (over: Partial<TreeOptions> = {}): TreeOptions => ({
  open: new Set(),
  filter: "",
  showSystem: false,
  ...over,
})

const labels = (rows: { label: string }[]) => rows.map((r) => r.label)

describe("flattenTree", () => {
  const shop = snap(
    schemaNode("public", [
      rel("orders", {
        columns: [
          { name: "id", type: "integer", notNull: true },
          { name: "customer_email", type: "text", notNull: false },
        ] as never,
      }),
      rel("big_orders", { kind: "view" }),
    ]),
    schemaNode("pg_catalog", [rel("pg_class")], true),
  )

  it("shows closed schemas, and hides the system ones", () => {
    const rows = flattenTree(shop, options())

    expect(labels(rows)).toEqual(["public"])
    expect(rows[0]).toMatchObject({ kind: "schema", open: false, depth: 0 })
  })

  it("shows the system schemas on request", () => {
    const rows = flattenTree(shop, options({ showSystem: true }))

    expect(labels(rows)).toEqual(["public", "pg_catalog"])
  })

  it("opens a schema to its tables and views with their kind", () => {
    const rows = flattenTree(
      shop,
      options({ open: new Set([schemaId("public")]) }),
    )

    expect(rows.map((r) => [r.label, r.detail, r.depth])).toEqual([
      ["public", "", 0],
      ["orders", "table", 1],
      ["big_orders", "view", 1],
    ])
  })

  it("opens a table to its columns, with the key marked", () => {
    const rows = flattenTree(
      shop,
      options({
        open: new Set([schemaId("public"), relationId("public", "orders")]),
      }),
    )

    expect(
      rows
        .filter((r) => r.kind === "column")
        .map((r) => [r.label, r.detail, r.depth]),
    ).toEqual([
      ["id", "integer, key", 2],
      ["customer_email", "text", 2],
    ])
  })

  it("opens every schema and only the tables with a matching column when filtering", () => {
    const rows = flattenTree(shop, options({ filter: "EMAIL" }))

    expect(rows.map((r) => [r.kind, r.label])).toEqual([
      ["schema", "public"],
      ["relation", "orders"],
      ["column", "customer_email"],
    ])
  })

  it("keeps a table whose name matches closed, and leaves out the rest", () => {
    const rows = flattenTree(shop, options({ filter: "big" }))

    expect(rows.map((r) => [r.kind, r.label, r.open])).toEqual([
      ["schema", "public", true],
      ["relation", "big_orders", false],
    ])
  })

  it("matches the schema name too, as the canvas does", () => {
    const rows = flattenTree(shop, options({ filter: "pub" }))

    expect(labels(rows)).toEqual(["public", "orders", "big_orders"])
  })

  it("shows nothing when nothing matches", () => {
    expect(flattenTree(shop, options({ filter: "zzz" }))).toEqual([])
  })

  it("keeps a table the role cannot read, marked", () => {
    const locked = snap(
      schemaNode("public", [rel("secret", { canSelect: false })]),
    )

    const rows = flattenTree(
      locked,
      options({ open: new Set([schemaId("public")]) }),
    )

    expect(rows[1]).toMatchObject({ label: "secret", canSelect: false })
  })

  describe("partitions", () => {
    const events = snap(
      schemaNode("public", [
        rel("events", { kind: "partitioned" }),
        rel("events_2026", { parentSchema: "public", parent: "events" }),
        rel("events_2027", { parentSchema: "public", parent: "events" }),
        rel("orders"),
      ]),
    )
    const open = (...ids: string[]) =>
      options({ open: new Set([schemaId("public"), ...ids]) })

    it("hangs under the parent, collapsed", () => {
      const rows = flattenTree(events, open())

      expect(labels(rows)).toEqual(["public", "events", "orders"])
      expect(rows[1]).toMatchObject({
        hasChildren: true,
        open: false,
        detail: "partitioned",
      })
    })

    it("shows the partitions when the parent is open", () => {
      const rows = flattenTree(events, open(relationId("public", "events")))

      expect(
        rows
          .filter((r) => r.kind === "relation")
          .map((r) => [r.label, r.depth]),
      ).toEqual([
        ["events", 1],
        ["events_2026", 2],
        ["events_2027", 2],
        ["orders", 1],
      ])
    })

    it("finds a partition by name, and opens its parent", () => {
      const rows = flattenTree(events, options({ filter: "2027" }))

      expect(labels(rows)).toEqual(["public", "events", "events_2027"])
    })

    it("lists a partition on its own when its parent is not in the snapshot", () => {
      const orphan = snap(
        schemaNode("public", [
          rel("p1", { parentSchema: "other", parent: "gone" }),
        ]),
      )

      const rows = flattenTree(orphan, open())

      expect(labels(rows)).toEqual(["public", "p1"])
    })
  })

  it("cuts a long list and says how many rows were left out", () => {
    const many = snap(
      schemaNode(
        "public",
        Array.from({ length: 1000 }, (_, i) => rel(`t${i}`)),
      ),
    )

    const rows = flattenTree(
      many,
      options({ open: new Set([schemaId("public")]) }),
    )

    expect(rows).toHaveLength(501)
    expect(rows.at(-1)).toMatchObject({ kind: "more", hidden: 501 })
  })

  it("flattens 5,000 relations quickly", () => {
    const many = snap(
      schemaNode(
        "public",
        Array.from({ length: 5000 }, (_, i) => rel(`table_${i}`)),
      ),
    )
    const start = performance.now()

    flattenTree(many, options({ filter: "table_4" }))
    flattenTree(many, options({ open: new Set([schemaId("public")]) }))

    expect(performance.now() - start).toBeLessThan(200)
  })
})

describe("relationNames", () => {
  it("names public tables plainly and the others with their schema, skipping system schemas", () => {
    const s = snap(
      schemaNode("public", [rel("orders")]),
      schemaNode("shop", [rel("items")]),
      schemaNode("pg_catalog", [rel("pg_class")], true),
    )

    expect(relationNames(s)).toEqual(["orders", "shop.items"])
  })
})

describe("browseSql", () => {
  it("quotes both names, doubling any quote", () => {
    expect(quoteIdent('we"ird')).toBe('"we""ird"')
    expect(browseSql("shop", "Mixed Case")).toBe(
      'select * from "shop"."Mixed Case" limit 100;',
    )
  })
})

describe("hasNoRelations", () => {
  it("is true for empty schemas, and for a database with only system tables unless they are shown", () => {
    expect(hasNoRelations(snap(schemaNode("public", [])), false)).toBe(true)
    const system = snap(
      schemaNode("public", []),
      schemaNode("pg_catalog", [rel("pg_class")], true),
    )
    expect(hasNoRelations(system, false)).toBe(true)
    expect(hasNoRelations(system, true)).toBe(false)
    expect(hasNoRelations(snap(schemaNode("public", [rel("a")])), false)).toBe(
      false,
    )
  })
})
