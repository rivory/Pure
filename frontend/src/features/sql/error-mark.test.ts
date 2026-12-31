import { describe, expect, it } from "vitest"

import { errorMark } from "./error-mark"
import { emptyRun, type TabRun } from "./session-store"

function failed(sql: string, position: number, sqlBefore = ""): TabRun {
  return {
    ...emptyRun,
    phase: "done",
    sql,
    sqlBefore,
    result: {
      statements: [{ error: { position, message: "nope" } }],
    } as unknown as TabRun["result"],
  }
}

const marked = (text: string, run: TabRun) => {
  const mark = errorMark(text, run)
  return mark && [text.slice(mark.from, mark.to), mark.line]
}

describe("errorMark", () => {
  it("covers the word at the position", () => {
    const sql = "select * from nope where id = 1"

    expect(marked(sql, failed(sql, 14))).toEqual(["nope", 1])
  })

  it("counts from the statement that was run, in bytes", () => {
    const before = "select 'é😀';\n"
    const sql = 'select "Né" from t'

    expect(marked(before + sql, failed(sql, 7, before))).toEqual(['"Né"', 2])
  })

  it("marks the last character when the input ended too soon", () => {
    const sql = "select (  "

    expect(marked(sql, failed(sql, 10))).toEqual(["(", 1])
  })

  it("stays while text is added after what was run", () => {
    expect(marked("selec 1;\nselect 2", failed("selec 1", 0))).toEqual([
      "selec",
      1,
    ])
  })

  it("is gone once what was run is edited", () => {
    expect(errorMark("select nope2", failed("select nope", 7))).toBeNull()
  })

  it("is nothing without a position, or while another run goes on", () => {
    expect(errorMark("select 1", failed("select 1", -1))).toBeNull()
    expect(errorMark("x", { ...failed("x", 0), phase: "running" })).toBeNull()
  })

  it("is of the plan while it is on screen", () => {
    const run = {
      ...failed("select nope", 7),
      plan: {
        sql: "select x",
        before: "select nope; ",
        estimate: null,
        measured: null,
        error: {
          code: "INTERNAL",
          sqlState: "42703",
          message: "no",
          position: 7,
        },
        shown: "estimate" as const,
      },
    }
    const text = "select nope; select x"

    expect(marked(text, run)).toEqual(["x", 1])
    expect(
      marked(text, { ...run, plan: { ...run.plan, shown: "rows" } }),
    ).toEqual(["nope", 1])
    expect(
      marked(text, { ...run, plan: { ...run.plan, error: null } }),
    ).toBeNull()
  })
})
