import { describe, expect, it } from "vitest"
import { connectionFormSchema } from "./connection-form-schema"
import { sshDefaults } from "./ssh-schema"

const values = {
  name: "",
  host: "localhost",
  port: "5432",
  username: "u",
  password: "",
  database: "",
  sslMode: "",
  sslRootCert: "",
  useSystemRoots: false,
  savePassword: false,
  readOnly: true,
  production: true,
  ssh: sshDefaults(undefined),
}

describe("the statement timeout", () => {
  it.each([
    ["", 0],
    [" 30 ", 30],
    ["86400", 86400],
  ])("reads %j as %d seconds", (typed, seconds) => {
    const parsed = connectionFormSchema.parse({
      ...values,
      statementTimeout: typed,
    })
    expect(parsed.statementTimeout).toBe(seconds)
  })

  it.each(["-1", "1.5", "a", "86401"])("refuses %j", (typed) => {
    const parsed = connectionFormSchema.safeParse({
      ...values,
      statementTimeout: typed,
    })
    expect(parsed.success).toBe(false)
  })
})
