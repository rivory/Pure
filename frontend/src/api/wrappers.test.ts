import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  Cancel,
  CloseAllSessions,
  CloseSession,
  GetPage,
  OpenSession,
  Run,
} from "../../wailsjs/go/app/QueryAPI"
import {
  GetSnapshot,
  GetTableInfo,
  ListDatabase,
  ListDatabaseNames,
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
  CloseAllSessions: vi.fn(),
  CloseSession: vi.fn(),
  GetPage: vi.fn(),
  OpenSession: vi.fn(),
  Run: vi.fn(),
}))
vi.mock("../../wailsjs/go/app/SchemaAPI", () => ({
  GetSnapshot: vi.fn(),
  GetTableInfo: vi.fn(),
  ListDatabase: vi.fn(),
  ListDatabaseNames: vi.fn(),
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
  it("reads database names and the snapshot", async () => {
    vi.mocked(ListDatabaseNames).mockResolvedValue(["app", "postgres"])
    vi.mocked(GetSnapshot).mockResolvedValue({ database: "app" } as never)

    await expect(schema.listDatabaseNames("uuid-1")).resolves.toEqual([
      "app",
      "postgres",
    ])
    await expect(schema.getSnapshot("uuid-1", "app")).resolves.toMatchObject({
      database: "app",
    })
    await schema.getSnapshot("uuid-1", "", true)

    expect(ListDatabaseNames).toHaveBeenCalledWith("uuid-1")
    expect(GetSnapshot).toHaveBeenNthCalledWith(1, "uuid-1", "app", false)
    expect(GetSnapshot).toHaveBeenNthCalledWith(2, "uuid-1", "", true)
  })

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

  it("closeAllSessions calls the bound method", async () => {
    vi.mocked(CloseAllSessions).mockResolvedValue()

    await query.closeAllSessions()

    expect(CloseAllSessions).toHaveBeenCalledTimes(1)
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
  it("openSession forwards the connection and the database", async () => {
    vi.mocked(OpenSession).mockResolvedValue("s1")

    await expect(query.openSession("uuid-1", "shop")).resolves.toBe("s1")
    expect(OpenSession).toHaveBeenCalledWith("uuid-1", "shop")

    await query.openSession("uuid-1")
    expect(OpenSession).toHaveBeenLastCalledWith("uuid-1", "")
  })

  it("run sends the user's SQL with the run id, not confirmed unless asked", async () => {
    vi.mocked(Run).mockResolvedValue({
      statements: [],
      skipped: 0,
      txStatus: "idle",
      durationMs: 1,
    } as never)

    await query.run("s1", "r1", "select 1")
    expect(Run).toHaveBeenLastCalledWith("s1", "r1", {
      sql: "select 1",
      policy: "user",
      confirmed: false,
    })

    await query.run("s1", "r2", "delete from t", true)
    expect(Run).toHaveBeenLastCalledWith("s1", "r2", {
      sql: "delete from t",
      policy: "user",
      confirmed: true,
    })
  })

  it("newRunId gives a different UUID each time", () => {
    const a = query.newRunId()
    expect(a).toMatch(/^[0-9a-f-]{36}$/)
    expect(query.newRunId()).not.toBe(a)
  })

  it("getPage, closeSession and cancel forward their arguments", async () => {
    vi.mocked(GetPage).mockResolvedValue({ rows: [], offset: 0, total: 0 })
    vi.mocked(CloseSession).mockResolvedValue()
    vi.mocked(Cancel).mockResolvedValue()

    await query.getPage("res", 500, 100)
    await query.closeSession("s1")
    await query.cancel("r1")

    expect(GetPage).toHaveBeenCalledWith("res", 500, 100)
    expect(CloseSession).toHaveBeenCalledWith("s1")
    expect(Cancel).toHaveBeenCalledWith("r1")
  })

  it("converts a rejection to an AppError", async () => {
    vi.mocked(Run).mockRejectedValue("boom")

    await expect(query.run("s", "r", "x")).rejects.toBeInstanceOf(AppError)
  })

  it("keeps CONFIRM_REQUIRED and BUSY with their detail", async () => {
    vi.mocked(Run).mockRejectedValueOnce(
      new Error(
        JSON.stringify({
          code: "CONFIRM_REQUIRED",
          message: "This script changes or removes data in bulk.",
          detail: "Statement 2: DELETE without WHERE affects every row",
          retryable: false,
        }),
      ),
    )
    vi.mocked(Run).mockRejectedValueOnce(
      new Error(
        JSON.stringify({
          code: "BUSY",
          message: "Still running",
          retryable: true,
        }),
      ),
    )

    await expect(query.run("s", "r", "x")).rejects.toMatchObject({
      code: "CONFIRM_REQUIRED",
      detail: "Statement 2: DELETE without WHERE affects every row",
    })
    await expect(query.run("s", "r", "x")).rejects.toMatchObject({
      code: "BUSY",
      retryable: true,
    })
  })
})

describe("window", () => {
  it("titleBarDoubleClick calls the bound method", async () => {
    vi.mocked(TitleBarPressedDouble).mockResolvedValue()

    await windowApi.titleBarDoubleClick()

    expect(TitleBarPressedDouble).toHaveBeenCalledTimes(1)
  })
})
