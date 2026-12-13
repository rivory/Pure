import { beforeEach, describe, expect, it, vi } from "vitest"

import { query } from "@/api"
import { byteLength } from "./byte-offset"
import { currentStatement, statementAt } from "./script-part"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  query: { statements: vi.fn() },
}))

const script = "select 1;\n\nselect 2; select 3\n"
const ranges = [
  { from: 0, to: 8 },
  { from: 11, to: 19 },
  { from: 21, to: 29 },
]
const at = (cursor: number) => {
  const found = statementAt(script, ranges, cursor)
  return found && script.slice(found.from, found.to)
}

describe("statementAt", () => {
  it("is the statement the cursor is in, its ends included", () => {
    expect(at(0)).toBe("select 1")
    expect(at(15)).toBe("select 2")
    expect(at(29)).toBe("select 3")
  })

  it("stays with the one that ends on the line, after its semicolon", () => {
    expect(at(9)).toBe("select 1")
    expect(at(20)).toBe("select 2")
  })

  it("goes to the next from a blank line, and to the last past the end", () => {
    expect(at(10)).toBe("select 2")
    expect(at(30)).toBe("select 3")
  })

  it("is nothing when there is no statement", () => {
    expect(statementAt("", [], 0)).toBeUndefined()
  })
})

describe("currentStatement", () => {
  beforeEach(() => vi.resetAllMocks())

  it("turns the byte offsets of Go into indexes of the string", async () => {
    const first = "select 'é😀';"
    const text = `${first}\nselect 2;`
    const start = byteLength(`${first}\n`)
    vi.mocked(query.statements).mockResolvedValue([
      { sql: "select 'é😀'", start: 0, end: byteLength(first) - 1 },
      { sql: "select 2", start, end: start + 8 },
    ] as never)

    expect(await currentStatement(text, text.length)).toEqual({
      sql: "select 2",
      before: `${first}\n`,
    })
  })

  it("does not ask for a text with one statement", async () => {
    expect(await currentStatement("select 1", 3)).toEqual({
      sql: "select 1",
      before: "",
    })
    expect(query.statements).not.toHaveBeenCalled()
  })
})
