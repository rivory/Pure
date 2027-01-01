import { describe, expect, it } from "vitest"
import type { CsvTable } from "@/api"
import { autoMap, checkMapping, pick } from "./mapping"

const column = (name: string, more: Partial<CsvTable["columns"][0]> = {}) => ({
  name,
  type: "text",
  required: false,
  sequence: false,
  ...more,
})
const table = (...columns: CsvTable["columns"]): CsvTable => ({
  columns,
  triggers: [],
})

describe("autoMap", () => {
  it("matches names without regard to case, spaces and underscores", () => {
    const t = table(column("user_id"), column("FullName"), column("note"))
    expect(autoMap(["User ID", "full_name", "other"], true, t)).toEqual([
      "user_id",
      "FullName",
      "",
    ])
  })

  it("takes the same name first, and each column once", () => {
    const t = table(column("Id"), column("id"))
    expect(autoMap(["ID", "id", "i d"], true, t)).toEqual(["Id", "id", ""])
    expect(autoMap(["a", "a"], true, table(column("a")))).toEqual(["a", ""])
  })

  it("leaves out what cannot be written", () => {
    const t = table(column("id", { excluded: "no" }), column("name"))
    expect(autoMap(["id", "name"], true, t)).toEqual(["", "name"])
    expect(autoMap(["Column 1", "Column 2", "Column 3"], false, t)).toEqual([
      "",
      "name",
      "",
    ])
  })

  it("maps nothing without a table", () => {
    expect(autoMap(["a", "b"], true, undefined)).toEqual(["", ""])
  })
})

describe("pick", () => {
  it("takes the column from the one that had it", () => {
    expect(pick({}, ["a", "b"], 1, "a")).toEqual({ 0: "", 1: "a" })
    expect(pick({ 0: "a" }, ["a", ""], 0, "")).toEqual({ 0: "" })
  })
})

describe("checkMapping", () => {
  it("says what is missing, left out and defaulted", () => {
    const t = table(
      column("id", { excluded: "numbered" }),
      column("made", { excluded: "computed" }),
      column("n", { sequence: true }),
      column("name", { required: true }),
      column("note"),
    )
    const check = checkMapping(["ID", "n"], true, t, ["", "n"])
    expect(check).toMatchObject({
      none: false,
      required: ["name"],
      sequences: ["n"],
      absent: ["note"],
    })
    expect(check.excluded.map((c) => c.name)).toEqual(["id"])
    expect(checkMapping(["a"], true, t, [""]).none).toBe(true)
  })
})
