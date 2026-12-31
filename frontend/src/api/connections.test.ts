import { beforeEach, describe, expect, it, vi } from "vitest"
import { model } from "../../wailsjs/go/models"
import {
  AddConnection,
  Connect,
  DeleteConnection,
  DuplicateConnection,
  KeychainAvailable,
  ListConnections,
  SetActiveConnection,
  TestConnection,
  TrustSSHHost,
  UpdateConnection,
} from "../../wailsjs/go/app/ConnectionsAPI"
import { AppError } from "./errors"
import * as connections from "./connections"

vi.mock("../../wailsjs/go/app/ConnectionsAPI", () => ({
  AddConnection: vi.fn(),
  Connect: vi.fn(),
  DeleteConnection: vi.fn(),
  DuplicateConnection: vi.fn(),
  KeychainAvailable: vi.fn(),
  ListConnections: vi.fn(),
  SetActiveConnection: vi.fn(),
  TestConnection: vi.fn(),
  TrustSSHHost: vi.fn(),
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
  sslRootCert: "",
  savePassword: true,
})

const creds = { password: "s3cret", sshSecret: "" }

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

  it("add forwards the connection and the secrets separately, in order, and returns the saved connection", async () => {
    const saved = new model.Connection({ ...conn, uuid: "u-1" })
    vi.mocked(AddConnection).mockResolvedValue(saved)

    await expect(connections.add(conn, creds)).resolves.toBe(saved)

    expect(AddConnection).toHaveBeenCalledTimes(1)
    expect(AddConnection).toHaveBeenCalledWith(conn, creds)
  })

  it("connect forwards the uuid and the secrets, in order", async () => {
    vi.mocked(Connect).mockResolvedValue()

    await connections.connect("u-1", creds)

    expect(Connect).toHaveBeenCalledWith("u-1", creds)
  })

  it("remove forwards the uuid", async () => {
    vi.mocked(DeleteConnection).mockResolvedValue()

    await connections.remove("u-1")

    expect(DeleteConnection).toHaveBeenCalledWith("u-1")
  })

  it("duplicate and test forward the uuid", async () => {
    const copy = new model.Connection({ ...conn, uuid: "u-2" })
    vi.mocked(DuplicateConnection).mockResolvedValue(copy)
    vi.mocked(TestConnection).mockResolvedValue()

    await expect(connections.duplicate("u-1")).resolves.toBe(copy)
    await connections.test("u-1")

    expect(DuplicateConnection).toHaveBeenCalledWith("u-1")
    expect(TestConnection).toHaveBeenCalledWith("u-1")
  })

  it("trustSSHHost forwards the address and the fingerprint, in order", async () => {
    vi.mocked(TrustSSHHost).mockResolvedValue()

    await connections.trustSSHHost("bastion:22", "SHA256:x")

    expect(TrustSSHHost).toHaveBeenCalledWith("bastion:22", "SHA256:x")
  })

  it("keychainAvailable returns the answer", async () => {
    vi.mocked(KeychainAvailable).mockResolvedValue(false)

    await expect(connections.keychainAvailable()).resolves.toBe(false)
    expect(KeychainAvailable).toHaveBeenCalledWith()
  })

  it("keeps PASSWORD_REQUIRED apart from AUTH_FAILED", async () => {
    vi.mocked(SetActiveConnection).mockRejectedValue(
      jsonError("PASSWORD_REQUIRED"),
    )

    await expect(connections.setActive(conn)).rejects.toMatchObject({
      code: "PASSWORD_REQUIRED",
    })
  })

  it("update forwards the connection and the secrets separately, in order", async () => {
    vi.mocked(UpdateConnection).mockResolvedValue()

    await connections.update(conn, creds)

    expect(UpdateConnection).toHaveBeenCalledTimes(1)
    expect(UpdateConnection).toHaveBeenCalledWith(conn, creds)
  })

  it("setActive forwards the connection", async () => {
    vi.mocked(SetActiveConnection).mockResolvedValue()

    await connections.setActive(conn)

    expect(SetActiveConnection).toHaveBeenCalledWith(conn)
  })

  it.each([
    ["list", () => connections.list(), ListConnections],
    ["add", () => connections.add(conn, creds), AddConnection],
    ["connect", () => connections.connect("u", creds), Connect],
    ["remove", () => connections.remove("u"), DeleteConnection],
    [
      "keychainAvailable",
      () => connections.keychainAvailable(),
      KeychainAvailable,
    ],
    ["update", () => connections.update(conn, creds), UpdateConnection],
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
