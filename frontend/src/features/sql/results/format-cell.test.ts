import { describe, expect, it } from "vitest"

import { describeCell, LONG, typeLabel } from "./format-cell"

describe("describeCell", () => {
  it("writes numbers, booleans and short text as they are", () => {
    expect(describeCell(42, "int4")).toEqual({ text: "42" })
    expect(describeCell("12345678901234567890.12", "numeric")).toEqual({
      text: "12345678901234567890.12",
    })
    expect(describeCell(false, "bool")).toEqual({ text: "false" })
  })

  it("tells NULL and the empty string apart, both muted", () => {
    expect(describeCell(null, "text")).toEqual({ text: "NULL", muted: true })
    expect(describeCell("", "text")).toEqual({ text: "''", muted: true })
  })

  it("shortens a uuid and keeps it whole to copy", () => {
    const id = "3f2a91c4-7b1e-4a52-9d30-1c8f5e2a7b60"

    expect(describeCell(id, "uuid")).toEqual({ text: "3f2a91c4…", id })
  })

  it("writes an array as PostgreSQL does", () => {
    expect(describeCell(["a", "b c", null, "", 'q"', "NULL"], "_text")).toEqual(
      { text: '{a,"b c",NULL,"","q\\"","NULL"}' },
    )
    expect(
      describeCell(
        [
          [1, 2],
          [3, 4],
        ],
        "_int4",
      ),
    ).toEqual({ text: "{{1,2},{3,4}}" })
  })

  it("keeps a JSON list as JSON, and offers it laid out", () => {
    expect(describeCell([1, 2], "jsonb")).toEqual({
      text: "[1,2]",
      full: "[\n  1,\n  2\n]",
    })
    expect(describeCell('{"a":1}', "json").full).toBe('{\n  "a": 1\n}')
    expect(describeCell("word", "jsonb")).toEqual({ text: "word" })
  })

  it("says the size of a bytea, cut or not", () => {
    expect(describeCell("\\xdeadbeef", "bytea")).toEqual({
      text: "\\xdeadbeef (4 B)",
    })
    expect(describeCell(`\\x${"ab".repeat(1024)}…2500`, "bytea")).toEqual({
      text: "\\xabababababababab… (2.4 KB)",
    })
  })

  it("cuts a long or multi-line value and keeps it whole", () => {
    const long = "x".repeat(LONG + 1)

    expect(describeCell(long, "text")).toEqual({
      text: "x".repeat(LONG),
      full: long,
    })
    expect(describeCell("a\nb", "text").full).toBe("a\nb")
  })
})

describe("typeLabel", () => {
  it("writes an array type with brackets", () => {
    expect(typeLabel("_text")).toBe("text[]")
    expect(typeLabel("int4")).toBe("int4")
  })
})
