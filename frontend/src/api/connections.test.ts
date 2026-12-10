import { beforeEach, describe, expect, it, vi } from "vitest"
import { model } from "../../wailsjs/go/models"
import {
  AddConnection,
  ListConnections,
  SetActiveConnection,
  UpdateConnection,
} from "../../wailsjs/go/app/ConnectionsAPI"
import { AppError } from "./errors"
import * as connections from "./connections"

vi.mock("../../wailsjs/go/app/ConnectionsAPI", () => ({
  AddConnection: vi.fn(),
  ListConnections: vi.fn(),
  SetActiveConnection: vi.fn(),
  UpdateConnection: vi.fn(),
}))

const conn = new model.Connection({
  id: 7,
  name: "local",
  type: "postgres",
  host: "127.0.0.1",
  port: 5432,
  username: "postgres",
  database: "app",
  sslMode: "prefer",
})

const jsonError = (code: string) =>
  new Error(JSON.stringify({ code, message: `${code} message` }))

beforeEach(() => {
  vi.resetAllMocks()
})

describe("connections", () => {
  it("list returns the connections", async () => {
    vi.mocked(ListConnections).mockResolvedValue([conn])

    await expect(connections.list()).resolves.toEqual([conn])
    expect(ListConnections).toHaveBeenCalledWith()
  })

  it("add forwards the connection and the password separately, in order", async () => {
    vi.mocked(AddConnection).mockResolvedValue()

    await connections.add(conn, "s3cret")

    expect(AddConnection).toHaveBeenCalledTimes(1)
    expect(AddConnection).toHaveBeenCalledWith(conn, "s3cret")
  })

  it("update forwards the connection and the password separately, in order", async () => {
    vi.mocked(UpdateConnection).mockResolvedValue()

    await connections.update(conn, "n3w")

    expect(UpdateConnection).toHaveBeenCalledTimes(1)
    expect(UpdateConnection).toHaveBeenCalledWith(conn, "n3w")
  })

  it("setActive forwards the connection", async () => {
    vi.mocked(SetActiveConnection).mockResolvedValue()

    await connections.setActive(conn)

    expect(SetActiveConnection).toHaveBeenCalledWith(conn)
  })

  it.each([
    ["list", () => connections.list(), ListConnections],
    ["add", () => connections.add(conn, "p"), AddConnection],
    ["update", () => connections.update(conn, "p"), UpdateConnection],
    ["setActive", () => connections.setActive(conn), SetActiveConnection],
  ] as const)("%s converts a rejection to an AppError", async (_, run, api) => {
    vi.mocked(api).mockRejectedValue(jsonError("AUTH_FAILED"))

    const e = await run().catch((x: unknown) => x)

    expect(e).toBeInstanceOf(AppError)
    expect(e).toMatchObject({
      code: "AUTH_FAILED",
      message: "AUTH_FAILED message",
    })
  })

  it("converts a plain text rejection to INTERNAL", async () => {
    vi.mocked(ListConnections).mockRejectedValue(new Error("db is locked"))

    await expect(connections.list()).rejects.toMatchObject({
      code: "INTERNAL",
      message: "db is locked",
    })
  })
})
