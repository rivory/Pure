import { describe, expect, it } from "vitest"
import type { Relation } from "@/api"
import { createTable, createView } from "./ddl"

const relation = (over: Record<string, unknown>) =>
  ({
    name: "orders",
    kind: "table",
    columns: [],
    constraints: [],
    indexes: [],
    ...over,
  }) as unknown as Relation

describe("createTable", () => {
  it("writes columns, constraints and the indexes of their own", () => {
    const sql = createTable(
      "public",
      relation({
        columns: [
          { name: "id", type: "bigint", notNull: true, identity: "always" },
          { name: "Total", type: "numeric", default: "0", notNull: true },
          {
            name: "double",
            type: "numeric",
            default: "(id * 2)",
            generated: true,
          },
          { name: "user", type: "text" },
        ],
        constraints: [{ name: "orders_pkey", definition: "PRIMARY KEY (id)" }],
        indexes: [
          {
            name: "orders_pkey",
            definition: "CREATE UNIQUE INDEX orders_pkey",
          },
          { name: "by_total", definition: "CREATE INDEX by_total ON orders" },
        ],
      }),
    )

    expect(sql).toBe(
      [
        "CREATE TABLE public.orders (",
        "    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,",
        '    "Total" numeric DEFAULT 0 NOT NULL,',
        "    double numeric GENERATED ALWAYS AS ((id * 2)) STORED,",
        '    "user" text,',
        "    CONSTRAINT orders_pkey PRIMARY KEY (id)",
        ");",
        "",
        "CREATE INDEX by_total ON orders;",
      ].join("\n"),
    )
  })

  it("says what it leaves out of partitioned tables", () => {
    expect(createTable("s", relation({ kind: "partitioned" }))).toContain(
      "-- The partition key is not shown.",
    )
    expect(createTable("s", relation({ parent: "everything" }))).toContain(
      "-- A partition of s.everything",
    )
  })

  it("keeps a name with line breaks inside its comment", () => {
    const sql = createTable(
      "s",
      relation({
        parentSchema: "a\rDROP TABLE x; --",
        parent: "b\r\nDROP TABLE y; --",
      }),
    )

    expect(sql.split(/[\r\n]/)[0]).toBe(
      '-- A partition of "a DROP TABLE x; --"."b DROP TABLE y; --"',
    )
    expect(sql.split(/[\r\n]/)[1]).toBe("CREATE TABLE s.orders (")
  })
})

describe("createView", () => {
  it("writes a view from its SELECT", () => {
    const sql = createView(
      "shop",
      relation({
        name: "Open orders",
        kind: "view",
        definition: "SELECT id\n   FROM orders\n  WHERE open",
      }),
    )

    expect(sql).toBe(
      'CREATE VIEW shop."Open orders" AS\nSELECT id\n   FROM orders\n  WHERE open;',
    )
  })

  it("writes a materialized view with its indexes", () => {
    const sql = createView(
      "shop",
      relation({
        name: "daily",
        kind: "matview",
        definition: "SELECT 1 AS n",
        indexes: [
          {
            name: "daily_n",
            definition: "CREATE INDEX daily_n ON shop.daily USING btree (n)",
          },
        ],
      }),
    )

    expect(sql).toBe(
      [
        "CREATE MATERIALIZED VIEW shop.daily AS",
        "SELECT 1 AS n;",
        "",
        "CREATE INDEX daily_n ON shop.daily USING btree (n);",
      ].join("\n"),
    )
  })
})
