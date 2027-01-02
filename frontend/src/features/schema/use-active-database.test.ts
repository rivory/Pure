import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it } from "vitest"
import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { useActiveDatabase } from "./use-active-database"

const orders = {
  connectionId: "a",
  database: "shop",
  schema: "public",
  table: "orders",
}

beforeEach(() => {
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useConnectionStore.setState({ activeKey: "a" })
})
afterEach(() => useConnectionStore.setState({ activeKey: null }))

it("stays on the database of a table whose structure is open", () => {
  useTabsStore.getState().openTable(orders)
  expect(renderHook(useActiveDatabase).result.current).toBe("shop")
})

it("is the connection's own when that table is on another connection", () => {
  useTabsStore.getState().openTable({ ...orders, connectionId: "b" })
  expect(renderHook(useActiveDatabase).result.current).toBe("")
})
