import { describe, expect, it } from "vitest"
import type { Relation, SchemaNode, Snapshot } from "@/api"
import {
  browseSql,
  flattenTree,
  matchesElsewhere,
  quoteIdent,
  relationId,
  relationNames,
  schemaOptions,
  shownSchema,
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
  objects: SchemaNode["objects"] = [],
): SchemaNode {
  return { name, system, relations, objects } as SchemaNode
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
  schema: "public",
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
    schemaNode("analytics", [rel("daily_orders")]),
    schemaNode("pg_catalog", [rel("pg_class")], true),
  )

  it("lists the tables and views of one schema, with their kind", () => {
    const rows = flattenTree(shop, options())

    expect(rows.map((r) => [r.label, r.detail, r.depth])).toEqual([
      ["orders", "table", 0],
      ["big_orders", "view", 0],
    ])
  })

  it("opens a table to its columns, with the key marked", () => {
    const rows = flattenTree(
      shop,
      options({ open: new Set([relationId("public", "orders")]) }),
    )

    expect(
      rows
        .filter((r) => r.kind === "column")
        .map((r) => [r.label, r.detail, r.depth]),
    ).toEqual([
      ["id", "integer, key", 1],
      ["customer_email", "text", 1],
    ])
  })

  it("opens only the tables with a matching column when filtering", () => {
    const rows = flattenTree(shop, options({ filter: "EMAIL" }))

    expect(rows.map((r) => [r.kind, r.label])).toEqual([
      ["relation", "orders"],
      ["column", "customer_email"],
    ])
  })

  it("keeps a table whose name matches closed, and leaves out the rest", () => {
    const rows = flattenTree(shop, options({ filter: "big" }))

    expect(rows.map((r) => [r.label, r.open])).toEqual([["big_orders", false]])
  })

  it("shows nothing when nothing matches, or for a schema that is gone", () => {
    expect(flattenTree(shop, options({ filter: "zzz" }))).toEqual([])
    expect(flattenTree(shop, options({ schema: "dropped" }))).toEqual([])
  })

  it("keeps a table the role cannot read, marked", () => {
    const locked = snap(
      schemaNode("public", [rel("secret", { canSelect: false })]),
    )

    const rows = flattenTree(locked, options())

    expect(rows[0]).toMatchObject({ label: "secret", canSelect: false })
  })

  describe("partitions", () => {
    const events = snap(
      schemaNode("public", [
        rel("events", { kind: "partitioned" }),
        rel("events_2026", { parentSchema: "public", parent: "events" }),
        rel("events_2027", { parentSchema: "public", parent: "events" }),
        rel("orders"),
      ]),
      schemaNode("archive", [
        rel("events_2019", { parentSchema: "public", parent: "events" }),
      ]),
    )

    it("hangs under the parent, collapsed", () => {
      const rows = flattenTree(events, options())

      expect(labels(rows)).toEqual(["events", "orders"])
      expect(rows[0]).toMatchObject({
        hasChildren: true,
        open: false,
        detail: "partitioned",
      })
    })

    it("shows the partitions when the parent is open", () => {
      const rows = flattenTree(
        events,
        options({ open: new Set([relationId("public", "events")]) }),
      )

      expect(
        rows
          .filter((r) => r.kind === "relation")
          .map((r) => [r.label, r.depth]),
      ).toEqual([
        ["events", 0],
        ["events_2026", 1],
        ["events_2027", 1],
        ["orders", 0],
      ])
    })

    it("finds a partition by name, and opens its parent", () => {
      const rows = flattenTree(events, options({ filter: "2027" }))

      expect(labels(rows)).toEqual(["events", "events_2027"])
    })

    it("lists a partition whose parent is in another schema", () => {
      const rows = flattenTree(events, options({ schema: "archive" }))

      expect(labels(rows)).toEqual(["events_2019"])
    })
  })

  it("cuts a long list and says how many rows were left out", () => {
    const many = snap(
      schemaNode(
        "public",
        Array.from({ length: 1000 }, (_, i) => rel(`t${i}`)),
      ),
    )

    const rows = flattenTree(many, options())

    expect(rows).toHaveLength(501)
    expect(rows.at(-1)).toMatchObject({ kind: "more", hidden: 500 })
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
    flattenTree(many, options())

    expect(performance.now() - start).toBeLessThan(200)
  })
})

describe("functions, sequences and enum types", () => {
  const s = snap(
    schemaNode("public", [rel("orders")], false, [
      { name: "order_total", kind: "function", args: ["integer"] },
      { name: "order_total", kind: "function", args: ["integer", "text"] },
      { name: "archive", kind: "procedure" },
      { name: "orders_id_seq", kind: "sequence" },
      { name: "order_status", kind: "enum" },
    ]),
    schemaNode("shop", [], false, [
      { name: "order_sum", kind: "aggregate", args: ["numeric"] },
    ]),
  )

  it("lists them after the tables, functions with their argument types", () => {
    const rows = flattenTree(s, options())

    expect(rows.map((r) => [r.kind, r.label, r.detail])).toEqual([
      ["relation", "orders", "table"],
      ["object", "order_total(integer)", "function"],
      ["object", "order_total(integer, text)", "function"],
      ["object", "archive()", "procedure"],
      ["object", "orders_id_seq", "sequence"],
      ["object", "order_status", "enum type"],
    ])
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
    expect(rows[2]).toMatchObject({
      name: "order_total",
      depth: 0,
      hasChildren: false,
    })
  })

  it("filters them by label", () => {
    const rows = flattenTree(s, options({ filter: "TEXT" }))

    expect(rows.map((r) => r.label)).toEqual(["order_total(integer, text)"])
  })

  it("shows a schema that has only objects", () => {
    expect(
      flattenTree(s, options({ schema: "shop" })).map((r) => r.label),
    ).toEqual(["order_sum(numeric)"])
  })

  it("counts them in the matches of other schemas", () => {
    expect(matchesElsewhere(s, "public", "sum", false)).toEqual([
      { schema: "shop", count: 1 },
    ])
  })

  it("counts them in the cut of a long list", () => {
    const rows = flattenTree(s, options({ maxRows: 2 }))

    expect(rows.at(-1)).toMatchObject({ kind: "more", hidden: 4 })
  })
})

describe("the schema select", () => {
  const s = snap(
    schemaNode("public", []),
    schemaNode("pg_catalog", [rel("pg_class")], true),
    schemaNode("shop", [rel("items"), rel("orders")]),
  )

  it("lists the user schemas with their counts, and the system ones last on request", () => {
    expect(schemaOptions(s, false).map((o) => [o.name, o.count])).toEqual([
      ["public", 0],
      ["shop", 2],
    ])
    expect(schemaOptions(s, true).map((o) => o.name)).toEqual([
      "public",
      "shop",
      "pg_catalog",
    ])
  })

  it("shows public when it has tables", () => {
    const both = snap(
      schemaNode("app", [rel("a")]),
      schemaNode("public", [rel("b")]),
    )

    expect(shownSchema(schemaOptions(both, false), undefined)).toBe("public")
  })

  it("shows the first schema with tables when public is empty or missing", () => {
    expect(shownSchema(schemaOptions(s, false), undefined)).toBe("shop")
    const none = snap(schemaNode("app", [rel("a")]))
    expect(shownSchema(schemaOptions(none, false), undefined)).toBe("app")
  })

  it("keeps the chosen schema while it exists", () => {
    const list = schemaOptions(s, false)

    expect(shownSchema(list, "public")).toBe("public")
    expect(shownSchema(list, "dropped")).toBe("shop")
    // A system schema that is hidden again is not shown.
    expect(shownSchema(list, "pg_catalog")).toBe("shop")
  })

  it("counts the matches in the other schemas", () => {
    expect(matchesElsewhere(s, "public", "ord", false)).toEqual([
      { schema: "shop", count: 1 },
    ])
    expect(matchesElsewhere(s, "shop", "ord", false)).toEqual([])
    expect(matchesElsewhere(s, "public", " ", false)).toEqual([])
    expect(matchesElsewhere(s, "public", "pg_", true)).toEqual([
      { schema: "pg_catalog", count: 1 },
    ])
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
