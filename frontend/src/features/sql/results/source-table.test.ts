import { describe, expect, it } from "vitest"

import type { ResultSet } from "@/api"
import { makeSnapshot } from "@/test/fixtures"
import { bareName, sourceTable } from "./source-table"

const snapshot = makeSnapshot([
  { name: "public", tables: [{ name: "Orders", columns: ["id", "note"] }] },
])
const columns = (...list: [string, number][]) =>
  list.map(([name, tableOid]) => ({
    name,
    tableOid,
  })) as unknown as ResultSet["columns"]

describe("sourceTable", () => {
  it("names the table all the columns come from, quoted if it must be", () => {
    expect(sourceTable(snapshot, columns(["id", 1], ["note", 1]))).toBe(
      'public."Orders"',
    )
  })

  it("has no name for an expression, two tables or a renamed column", () => {
    expect(sourceTable(snapshot, columns(["id", 1], ["n", 0]))).toBe("")
    expect(sourceTable(snapshot, columns(["id", 1], ["id", 2]))).toBe("")
    expect(sourceTable(snapshot, columns(["key", 1]))).toBe("")
    expect(sourceTable(undefined, columns(["id", 1]))).toBe("")
  })
})

describe("bareName", () => {
  it("is the table alone, without quotes", () => {
    expect(bareName("public.orders")).toBe("orders")
    expect(bareName('public."My ""big"" t.able"')).toBe('My "big" t.able')
    expect(bareName('"A.b".orders')).toBe("orders")
    expect(bareName("")).toBe("")
  })
})
