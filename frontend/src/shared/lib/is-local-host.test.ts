import { describe, expect, it } from "vitest"
import { isLocalHost } from "./is-local-host"

// The cases of TestResolveSSLMode in internal/model/connection_test.go. Change
// both together.
describe("isLocalHost", () => {
  it.each([
    "localhost",
    "LOCALHOST",
    "127.0.0.1",
    "127.0.0.5",
    "127.255.255.255",
    "::1",
    "[::1]",
    "/var/run/postgresql",
  ])("%s is local", (host) => {
    expect(isLocalHost(host)).toBe(true)
  })

  it.each([
    "db.example.com",
    "10.0.0.5",
    "192.168.1.10",
    "2001:db8::1",
    "localhost.example.com",
    "127.0.0.1.example.com",
    "128.0.0.1",
    "127.0.0",
    "127.0.0.256",
    "",
  ])("%s is not local", (host) => {
    expect(isLocalHost(host)).toBe(false)
  })
})
