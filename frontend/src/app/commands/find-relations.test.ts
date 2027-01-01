import { describe, expect, it } from "vitest"
import type { Relation, Snapshot } from "@/api"
import { findRelations } from "./find-relations"

const rel = (name: string, parent?: string) =>
  ({
    name,
    kind: "table",
    canSelect: true,
    columns: [],
    parent,
  }) as unknown as Relation
const snapshot = {
  schemas: [
    { name: "audit", relations: [rel("log")] },
    { name: "pg_catalog", system: true, relations: [rel("pg_class")] },
    {
      name: "public",
      relations: [rel("events"), rel("events_2026", "events"), rel("orders")],
    },
  ],
} as unknown as Snapshot
const names = (...args: [string, number?, string?]) =>
  findRelations(snapshot, ...args).map((r) => `${r.schema}.${r.name}`)

describe("findRelations without a text", () => {
  it("lists the tables, those of the schema shown first, without partitions", () => {
    expect(names("", 20, "public")).toEqual([
      "public.events",
      "public.orders",
      "audit.log",
    ])
  })

  it("keeps to the limit", () => {
    expect(names("", 1, "public")).toEqual(["public.events"])
  })

  it("still finds a partition by its name", () => {
    expect(names("2026")).toEqual(["public.events_2026"])
  })
})
