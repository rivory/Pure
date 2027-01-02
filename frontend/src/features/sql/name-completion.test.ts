import { CompletionContext } from "@codemirror/autocomplete"
import { PostgreSQL, sql } from "@codemirror/lang-sql"
import { EditorState } from "@codemirror/state"
import { describe, expect, it, vi } from "vitest"

import { makeSnapshot } from "@/test/fixtures"
import { completeColumns } from "./column-completion"
import { completeNames } from "./name-completion"

const snapshot = makeSnapshot([
  {
    name: "public",
    tables: [
      { name: "orders", columns: ["id", "customerEmail", "order"] },
      { name: "User" },
    ],
  },
  { name: "shop", tables: [{ name: "items", columns: ["sku"] }] },
  { name: "pg_catalog", system: true, tables: [{ name: "pg_class" }] },
])

// What the editor would offer at the "|" of a script, asked with the keys.
async function complete(
  script: string,
  {
    shown = "public",
    explicit = true,
    from = snapshot,
    created = () => {},
  } = {},
) {
  const pos = script.indexOf("|")
  const state = EditorState.create({
    doc: script.replace("|", ""),
    selection: { anchor: pos },
    extensions: [
      sql({ dialect: PostgreSQL }),
      ...[completeNames(from, shown), completeColumns(from, shown)].map(
        (autocomplete) => PostgreSQL.language.data.of({ autocomplete }),
      ),
    ],
  })
  created()
  const context = new CompletionContext(state, pos, explicit)
  const sources = state.languageDataAt<
    (c: CompletionContext) => ReturnType<typeof Object> | null
  >("autocomplete", pos)
  const results = await Promise.all(sources.map((source) => source(context)))
  return results.flatMap(
    (r) =>
      (r as { options?: { label: string; apply?: unknown }[] } | null)
        ?.options ?? [],
  )
}
const labels = async (script: string, shown?: string) =>
  (await complete(script, { shown })).map((o) => o.label)

describe("completion from the schema", () => {
  // The editor stops reading the SQL after 20 ms, and goes on when it is idle.
  it("does not miss names when the editor had no time to read the SQL", async () => {
    let now = Date.now()
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 25))
    try {
      const offered = await complete("select o.| from orders o", {
        created: () => clock.mockRestore(),
      })
      expect(offered.map((o) => o.label)).toContain("customerEmail")
    } finally {
      clock.mockRestore()
    }
  })

  // A busy computer can stop the app for longer than it may spend on reading.
  it("does not miss names after one long pause", async () => {
    let now = Date.now()
    let pause = 0
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 25))
    try {
      const offered = await complete("select o.| from orders o", {
        created: () => {
          clock.mockImplementation(() => (pause++ === 1 ? (now += 1000) : now))
        },
      })
      expect(offered.map((o) => o.label)).toContain("customerEmail")
    } finally {
      clock.mockRestore()
    }
  })

  it("offers the shown schema's tables by their short name, and the schemas", async () => {
    const offered = await labels("select * from |")

    expect(offered).toEqual(expect.arrayContaining(["orders", "shop"]))
    expect(offered).not.toContain("items")
    expect(offered).not.toContain("pg_catalog")
  })

  it("follows the schema the sidebar shows", async () => {
    expect(await labels("select * from |", "shop")).toContain("items")
  })

  it("offers the tables of a schema written before a dot", async () => {
    expect(await labels("select * from shop.|")).toEqual(["items"])
  })

  it("offers the columns of a table or its alias", async () => {
    expect(await labels("select orders.| from orders")).toContain("id")
    expect(await labels("select o.| from orders o")).toContain("id")
    expect(await labels("select i.| from shop.items i")).toEqual(["sku"])
  })

  it("quotes the names PostgreSQL would not read bare", async () => {
    const tables = await complete("select * from |")
    const columns = await complete("select orders.| from orders")

    expect(tables.find((o) => o.label === "User")?.apply).toBe('"User"')
    expect(columns.find((o) => o.label === "order")?.apply).toBe('"order"')
    expect(columns.find((o) => o.label === "customerEmail")?.apply).toBe(
      '"customerEmail"',
    )
    expect(columns.find((o) => o.label === "id")?.apply).toBeUndefined()
  })
})

describe("completion of names", () => {
  it("offers the aliases, those of a WITH too", async () => {
    expect(
      await labels("with w as (select 1) select | from w x, orders o"),
    ).toEqual(expect.arrayContaining(["x", "o"]))
  })

  it("offers the columns of an alias inside a subquery and in an UPDATE", async () => {
    expect(
      await labels("select (select i.| from shop.items i) from orders"),
    ).toEqual(["sku"])
    expect(await labels("update shop.items i set sku = i.|")).toEqual(["sku"])
  })

  it("offers the columns after a schema and a table, quoted or not", async () => {
    expect(await labels("select shop.items.|")).toEqual(["sku"])
    expect(await labels('select "shop"."items".|')).toEqual(["sku"])
    expect(await labels("select Orders.| from Orders")).toContain("id")
  })

  it("completes a name in quotes, with its quotes", async () => {
    const offered = await complete('select * from "Us|"')

    expect(offered).toContainEqual(
      expect.objectContaining({ label: '"User"', apply: undefined }),
    )
  })

  it("offers nothing after the dot of an unknown name, or in a comment", async () => {
    expect(await labels("select nobody.|")).toEqual([])
    expect(await labels("select 1 -- ord|")).toEqual([])
    expect(await labels("select 'ord|'")).toEqual([])
  })

  it("waits for a letter, unless it is asked", async () => {
    const typed = { explicit: false }

    expect(await complete("select * from |", typed)).toEqual([])
    expect(await complete("select * from o|", typed)).not.toEqual([])
    expect(await complete("select * from shop.|", typed)).not.toEqual([])
  })

  // A list of all the columns of all the tables, as lang-sql wants, takes about a
  // second to build for 10,000 tables.
  it("reads the columns of the table it needs only", async () => {
    let reads = 0
    const many = makeSnapshot([
      {
        name: "public",
        tables: Array.from({ length: 300 }, (_, i) => ({ name: `t_${i}` })),
      },
    ])
    for (const rel of many.schemas[0].relations) {
      const { columns } = rel
      Object.defineProperty(rel, "columns", {
        get: () => {
          reads++
          return columns
        },
      })
    }

    const offered = await complete("select * from t|", { from: many })
    expect(offered.filter((o) => /^t_/.test(o.label))).toHaveLength(300)
    expect(reads).toBe(0)
    await complete("select t_7.| from t_7", { from: many })
    expect(reads).toBeLessThan(5)
  })
})

describe("the columns of the tables in the statement", () => {
  it.each([
    ["select * from orders order by |"],
    ["select * from orders order by cu|"],
    ["SELECT * FROM orders WHERE cu|"],
    ["select cu| from orders"],
    ["select count(cu|) from orders"],
    ["select * from public.orders group by cu|;"],
    ["select * from orders where id = 1 and cu|"],
    ["update orders set cu|"],
    ["insert into orders (cu|"],
    ["select 1;\nselect * from orders order by cu|;\nselect 2"],
  ])("are offered in %s", async (script) => {
    expect(await labels(script)).toContain("customerEmail")
  })

  it.each([
    ["select * from or|"],
    ["select * from orders, o|"],
    ["select * from orders join o|"],
    ["select * from orders; select cu|"],
    ["select * from shop.items order by cu|"],
  ])("are not offered in %s", async (script) => {
    expect(await labels(script)).not.toContain("customerEmail")
  })

  it("come from every table, and from around a subquery", async () => {
    const joined = await labels(
      "select * from orders o join shop.items i on i.sku = o.id order by |",
    )
    expect(joined).toEqual(expect.arrayContaining(["sku", "customerEmail"]))
    expect(
      await labels(
        "select * from orders where exists (select 1 from shop.items where s|)",
      ),
    ).toEqual(expect.arrayContaining(["sku", "customerEmail"]))
  })

  it("name their table when two have the same column", async () => {
    const both = (
      await complete("select * from orders a join orders b on true where |")
    ).filter((o) => o.label === "id" && o.apply)
    expect(both.map((o) => o.apply)).toEqual(["a.id", "b.id"])
  })
})
