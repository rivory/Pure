import { describe, expect, it } from "vitest"
import { buildGraph, pathSql, tableId, type Graph } from "./graph"
import { findPaths } from "./paths"
import { makeKey, makeLinked, makeSchema } from "./test-data"

const graphOf = (names: string[], keys: string[]) =>
  buildGraph(
    makeLinked(
      [{ name: "public", tables: names.map((name) => ({ name })) }],
      keys.map((k) => makeKey(k)),
    ),
  )
const id = (name: string) => tableId("public", name)
const find = (graph: Graph, from: string, to: string) =>
  findPaths(graph, id(from), id(to)).map((p) =>
    p.tables.map((t) => t.name).join(" "),
  )

const shop = graphOf(
  ["users", "orders", "items", "products", "reviews", "tags"],
  [
    "orders.user_id > users.id",
    "items.order_id > orders.id",
    "items.product_id > products.id",
    "reviews.user_id > users.id",
    "reviews.product_id > products.id",
  ],
)

describe("findPaths", () => {
  it("gives the shortest first, over keys in either direction", () => {
    expect(find(shop, "users", "products")).toEqual([
      "users reviews products",
      "users orders items products",
    ])
    expect(find(shop, "products", "users")[0]).toBe("products reviews users")
  })

  it("is empty when there is no way, for the same table and for no table", () => {
    expect(find(shop, "users", "tags")).toEqual([])
    expect(find(shop, "users", "users")).toEqual([])
    expect(find(shop, "users", "gone")).toEqual([])
    expect(find(shop, "gone", "users")).toEqual([])
  })

  it("goes through cycles and tables that point to themselves", () => {
    const graph = graphOf(
      ["a", "b", "c", "d"],
      ["a.b > b.id", "b.c > c.id", "c.a > a.id", "b.b > b.id", "d.c > c.id"],
    )

    expect(find(graph, "a", "d")).toEqual(["a c d", "a b c d"])
  })

  it("tells two keys between the same tables apart", () => {
    const graph = graphOf(
      ["orders", "users"],
      ["orders.buyer_id > users.id", "orders.seller_id > users.id"],
    )
    const paths = findPaths(graph, id("orders"), id("users"))

    expect(paths.map((p) => p.links[0].fromColumns[0])).toEqual([
      "buyer_id",
      "seller_id",
    ])
  })

  it("finds a long way when it is the only one", () => {
    const names = Array.from({ length: 30 }, (_, i) => `t${i}`)
    const graph = graphOf(
      names,
      names.slice(1).map((name, i) => `${name}.up > t${i}.id`),
    )

    expect(find(graph, "t0", "t29")).toEqual([names.join(" ")])
  })

  // The bounds are loose, for a busy computer.
  it("is quick on 2,000 tables, and in one where every table is linked", () => {
    const time = (graph: Graph, from: string, to: string) => {
      const start = performance.now()
      expect(find(graph, from, to).length).toBeGreaterThan(0)
      return performance.now() - start
    }
    const names = Array.from({ length: 80 }, (_, i) => `t${i}`)
    const dense = graphOf(
      names,
      names.flatMap((a, i) =>
        names.slice(i + 1).map((b) => `${a}.${b} > ${b}.id`),
      ),
    )

    expect(
      time(buildGraph(makeSchema(40)), "table_1", "table_39"),
    ).toBeLessThan(200)
    expect(
      time(buildGraph(makeSchema(2000)), "table_1", "table_1999"),
    ).toBeLessThan(1000)
    expect(time(dense, "t0", "t79")).toBeLessThan(1000)
  })
})

describe("pathSql", () => {
  const sql = (graph: Graph, from: string, to: string) => {
    const [path] = findPaths(graph, from, to)
    return pathSql(path.tables, path.links)
  }

  it("joins each table to the one before it", () => {
    expect(sql(shop, id("users"), id("products"))).toBe(
      [
        "SELECT *",
        "FROM public.users",
        "JOIN public.reviews",
        "  ON users.id = reviews.user_id",
        "JOIN public.products",
        "  ON products.id = reviews.product_id;",
      ].join("\n"),
    )
  })

  it("quotes names, joins on every column and tells equal names apart", () => {
    const graph = buildGraph(
      makeLinked(
        [
          { name: "public", tables: [{ name: "Order" }, { name: "item" }] },
          { name: "Old", tables: [{ name: "Order" }, { name: "Order_2" }] },
        ],
        [
          makeKey("item.a,b > Order.x,Y"),
          makeKey("item.old > Old/Order.id"),
          makeKey("Old/Order_2.o > Old/Order.id"),
        ],
      ),
    )

    expect(
      sql(graph, tableId("public", "Order"), tableId("Old", "Order_2")),
    ).toBe(
      [
        "SELECT *",
        'FROM public."Order"',
        "JOIN public.item",
        '  ON "Order".x = item.a',
        '  AND "Order"."Y" = item.b',
        'JOIN "Old"."Order" AS "Order_3"',
        '  ON "Order_3".id = item.old',
        'JOIN "Old"."Order_2"',
        '  ON "Order_3".id = "Order_2".o;',
      ].join("\n"),
    )
  })
})
