import { beforeEach, describe, expect, it, vi } from "vitest"
import { Cancel, Query } from "../../wailsjs/go/app/QueryAPI"
import {
  GetTableInfo,
  ListDatabase,
  ListTableForDatabase,
  ListTables,
} from "../../wailsjs/go/app/SchemaAPI"
import { TitleBarPressedDouble } from "../../wailsjs/go/app/WindowAPI"
import { AppError } from "./errors"
import * as query from "./query"
import * as schema from "./schema"
import * as windowApi from "./window"

vi.mock("../../wailsjs/go/app/QueryAPI", () => ({
  Cancel: vi.fn(),
  Query: vi.fn(),
}))
vi.mock("../../wailsjs/go/app/SchemaAPI", () => ({
  GetTableInfo: vi.fn(),
  ListDatabase: vi.fn(),
  ListTableForDatabase: vi.fn(),
  ListTables: vi.fn(),
}))
vi.mock("../../wailsjs/go/app/WindowAPI", () => ({
  TitleBarPressedDouble: vi.fn(),
}))

beforeEach(() => {
  vi.resetAllMocks()
})

describe("schema", () => {
  it("forwards arguments and returns the result", async () => {
    vi.mocked(ListDatabase).mockResolvedValue([])
    vi.mocked(ListTables).mockResolvedValue(["users"])
    vi.mocked(GetTableInfo).mockResolvedValue([])
    vi.mocked(ListTableForDatabase).mockResolvedValue(["orders"])

    await expect(schema.listDatabases()).resolves.toEqual([])
    await expect(schema.listTables("uuid-1")).resolves.toEqual(["users"])
    await expect(schema.getTableInfo("uuid-2")).resolves.toEqual([])
    await expect(schema.listTableForDatabase("app")).resolves.toEqual([
      "orders",
    ])

    expect(ListTables).toHaveBeenCalledWith("uuid-1")
    expect(GetTableInfo).toHaveBeenCalledWith("uuid-2")
    expect(ListTableForDatabase).toHaveBeenCalledWith("app")
  })

  it("converts a rejection to an AppError", async () => {
    vi.mocked(ListDatabase).mockRejectedValue(
      new Error(JSON.stringify({ code: "CONN_REFUSED", message: "refused" })),
    )

    const e = await schema.listDatabases().catch((x: unknown) => x)

    expect(e).toBeInstanceOf(AppError)
    expect(e).toMatchObject({ code: "CONN_REFUSED" })
  })
})

describe("query", () => {
  it("run forwards the connection and the SQL in order", async () => {
    vi.mocked(Query).mockResolvedValue({ columns: ["a"], rows: [[1]] })

    await expect(query.run("uuid-1", "select 1")).resolves.toEqual({
      columns: ["a"],
      rows: [[1]],
    })
    expect(Query).toHaveBeenCalledWith("uuid-1", "select 1")
  })

  it("cancel forwards the id", async () => {
    vi.mocked(Cancel).mockResolvedValue()

    await query.cancel("q1")

    expect(Cancel).toHaveBeenCalledWith("q1")
  })

  it("converts a rejection to an AppError", async () => {
    vi.mocked(Query).mockRejectedValue("boom")

    await expect(query.run("u", "s")).rejects.toBeInstanceOf(AppError)
  })
})

describe("window", () => {
  it("titleBarDoubleClick calls the bound method", async () => {
    vi.mocked(TitleBarPressedDouble).mockResolvedValue()

    await windowApi.titleBarDoubleClick()

    expect(TitleBarPressedDouble).toHaveBeenCalledTimes(1)
  })
})
