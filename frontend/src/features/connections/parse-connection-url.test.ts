import { describe, expect, it } from "vitest"
import {
  looksLikeConnectionUrl,
  parseConnectionUrl,
  type ParseResult,
} from "./parse-connection-url"

function values(input: string) {
  const result = parseConnectionUrl(input)
  if (!result.ok) throw new Error(`not parsed: ${result.reason}`)
  return result
}

describe("parseConnectionUrl", () => {
  it("reads every part of a full URL", () => {
    expect(
      values("postgres://app:s3cret@db.example.com:6543/shop?sslmode=require")
        .values,
    ).toEqual({
      username: "app",
      password: "s3cret",
      host: "db.example.com",
      port: 6543,
      database: "shop",
      sslMode: "require",
    })
  })

  it("accepts the postgresql scheme in any case, and surrounding space", () => {
    expect(values("  PostgreSQL://u@h/d \n").values).toMatchObject({
      username: "u",
      host: "h",
      database: "d",
    })
  })

  it("uses 5432 when the port is missing, and leaves out what is missing", () => {
    expect(values("postgres://db.example.com").values).toEqual({
      host: "db.example.com",
      port: 5432,
    })
  })

  it("decodes percent-encoded user, password and database", () => {
    expect(
      values("postgres://a%40b:p%3Aw%2Fd%23@h/my%20db").values,
    ).toMatchObject({
      username: "a@b",
      password: "p:w/d#",
      database: "my db",
    })
  })

  it("handles an IPv6 host and its port", () => {
    expect(values("postgres://u:p@[::1]:5433/d").values).toMatchObject({
      host: "::1",
      port: 5433,
    })
  })

  it.each(["disable", "prefer", "require", "verify-ca", "verify-full"])(
    "maps sslmode=%s directly",
    (mode) => {
      expect(values(`postgres://h/d?sslmode=${mode}`).values.sslMode).toBe(mode)
    },
  )

  it("maps allow to prefer, with a note", () => {
    const result = values("postgres://h/d?sslmode=allow")
    expect(result.values.sslMode).toBe("prefer")
    expect(result.notes).toEqual([{ kind: "allowMapped" }])
  })

  it("leaves the mode alone for an unknown value, with a note", () => {
    const result = values("postgres://h/d?sslmode=sometimes")
    expect(result.values.sslMode).toBeUndefined()
    expect(result.notes).toEqual([
      { kind: "unknownSslMode", value: "sometimes" },
    ])
  })

  it("points to the certificate file for sslrootcert, and lists other parameters once", () => {
    const result = values(
      "postgres://h/d?sslrootcert=/x/root.crt&application_name=a&connect_timeout=5",
    )
    expect(result.notes).toEqual([
      { kind: "rootCertFile" },
      { kind: "ignored", names: ["application_name", "connect_timeout"] },
    ])
  })

  it.each<[string, ParseResult["ok"] extends true ? never : string]>([
    ["host=localhost port=5432 dbname=x", "keyValue"],
    ["postgres://a:5432,b:5432/db", "manyHosts"],
    ["postgres://u:p@a:1,b:2/db?sslmode=require", "manyHosts"],
    ["db.example.com", "notAUrl"],
    ["mysql://u@h/d", "notAUrl"],
    ["postgres://u@h:notaport/d", "invalid"],
    ["postgres://u:100%@h/d", "invalid"],
  ])("refuses %s", (input, reason) => {
    expect(parseConnectionUrl(input)).toEqual({ ok: false, reason })
  })
})

describe("looksLikeConnectionUrl", () => {
  it("is true for the two schemes only", () => {
    expect(looksLikeConnectionUrl(" postgres://h")).toBe(true)
    expect(looksLikeConnectionUrl("postgresql://h")).toBe(true)
    expect(looksLikeConnectionUrl("db.example.com")).toBe(false)
    expect(looksLikeConnectionUrl("")).toBe(false)
  })
})
