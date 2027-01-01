import { CompletionContext } from "@codemirror/autocomplete"
import { PostgreSQL, sql } from "@codemirror/lang-sql"
import { EditorState } from "@codemirror/state"
import { describe, expect, it } from "vitest"

import { makeSnapshot } from "@/test/fixtures"
import { completeColumns } from "./column-completion"
import { schemaNamespace } from "./schema-namespace"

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
async function complete(script: string, shown = "public") {
  const pos = script.indexOf("|")
  const state = EditorState.create({
    doc: script.replace("|", ""),
    selection: { anchor: pos },
    extensions: [
      sql({
        dialect: PostgreSQL,
        schema: schemaNamespace(snapshot, shown),
        defaultSchema: shown,
      }),
      PostgreSQL.language.data.of({
        autocomplete: completeColumns(snapshot, shown),
      }),
    ],
  })
  const context = new CompletionContext(state, pos, true)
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
  (await complete(script, shown)).map((o) => o.label)

describe("completion from the schema", () => {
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
