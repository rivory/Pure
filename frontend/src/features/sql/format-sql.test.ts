import { describe, expect, it } from "vitest"

import { formatSql } from "./format-sql"

describe("formatSql", () => {
  it("puts one clause on a line, with keywords in capitals", async () => {
    expect(await formatSql("select id, name from users where id = 1;")).toBe(
      "SELECT\n  id,\n  name\nFROM\n  users\nWHERE\n  id = 1;",
    )
  })

  it("keeps PostgreSQL syntax, strings and comments as written", async () => {
    const out = await formatSql(
      `select a::text, b->>'x', d@>'{}', E'a\\'b;  c', "Weird Name", $$ body  select  $$ -- Note\nfrom t where a = $1`,
    )

    for (const kept of [
      "a::text",
      "b ->> 'x'",
      "d @> '{}'",
      "E'a\\'b;  c'",
      '"Weird Name"',
      "$$ body  select  $$",
      "-- Note",
      "$1",
    ]) {
      expect(out).toContain(kept)
    }
  })

  it("leaves the white space around the statement, and an empty text", async () => {
    expect(await formatSql("\n\nselect 1\n")).toBe("\n\nSELECT\n  1\n")
    expect(await formatSql("  \n")).toBe("  \n")
  })

  it("is stable", async () => {
    const once = await formatSql("select * from t order by 1")

    expect(await formatSql(once)).toBe(once)
  })
})
