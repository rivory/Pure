import { CompletionContext } from "@codemirror/autocomplete"
import { PostgreSQL, sql } from "@codemirror/lang-sql"
import { EditorState } from "@codemirror/state"
import { describe, expect, it } from "vitest"

import { makeSnapshot } from "@/test/fixtures"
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
