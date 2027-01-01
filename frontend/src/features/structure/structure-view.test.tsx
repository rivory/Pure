import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppError, schema, type Definitions } from "@/api"
import { makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { StructureView } from "./structure-view"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  schema: { getSnapshot: vi.fn(), getDefinitions: vi.fn() },
}))

const target = {
  connectionId: "c",
  database: "",
  schema: "public",
  table: "orders",
}

beforeEach(() => {
  vi.mocked(schema.getSnapshot).mockResolvedValue(
    makeSnapshot([
      {
        name: "public",
        tables: [
          { name: "orders", columns: ["id", "note"] },
          {
            name: "open_orders",
            kind: "view",
            columns: ["id"],
          },
        ],
      },
    ]),
  )
  // The fixture numbers the tables from 1.
  vi.mocked(schema.getDefinitions).mockImplementation(async (_c, _d, oid) =>
    oid === 1
      ? ({
          constraints: [
            { name: "orders_pkey", definition: "PRIMARY KEY (id)" },
          ],
          indexes: [{ name: "by_note", definition: "CREATE INDEX by_note" }],
        } as Definitions)
      : ({
          definition: "SELECT id\n   FROM orders\n  WHERE open",
          constraints: [],
          indexes: [],
        } as unknown as Definitions),
  )
})

describe("the structure of a table", () => {
  it("lists its columns, and writes it as CREATE TABLE", async () => {
    const user = userEvent.setup()
    renderWithProviders(<StructureView target={target} />)

    expect(
      await screen.findByRole("region", { name: "Columns" }),
    ).toHaveTextContent("note")
    expect(
      await screen.findByRole("region", { name: "Indexes" }),
    ).toHaveTextContent("CREATE INDEX by_note")
    await user.click(screen.getByRole("button", { name: "DDL" }))

    expect(screen.getByText(/CREATE TABLE public\.orders/)).toHaveTextContent(
      "CONSTRAINT orders_pkey PRIMARY KEY (id)",
    )
  })

  it("shows the columns at once, and offers to read the rest again", async () => {
    const user = userEvent.setup()
    vi.mocked(schema.getDefinitions).mockRejectedValueOnce(
      new AppError("INTERNAL", "The server did not answer."),
    )
    renderWithProviders(<StructureView target={target} />)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server did not answer.",
    )
    expect(screen.getByRole("region", { name: "Columns" })).toBeInTheDocument()
    // Half a statement is not offered.
    expect(
      screen.getByRole("button", { name: "Copy CREATE TABLE" }),
    ).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Try again" }))

    expect(
      await screen.findByRole("region", { name: "Constraints" }),
    ).toHaveTextContent("PRIMARY KEY (id)")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("says when the table is gone", async () => {
    renderWithProviders(<StructureView target={{ ...target, table: "old" }} />)

    expect(
      await screen.findByText("public.old no longer exists."),
    ).toBeInTheDocument()
  })
})

describe("the structure of a view", () => {
  it("shows its SELECT, and writes it as CREATE VIEW", async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <StructureView target={{ ...target, table: "open_orders" }} />,
    )

    expect(
      await screen.findByRole("region", { name: "Definition" }),
    ).toHaveTextContent("WHERE open")
    expect(
      screen.getByRole("button", { name: "Copy CREATE VIEW" }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "DDL" }))

    expect(
      screen.getByText(/CREATE VIEW public\.open_orders AS/),
    ).toBeInTheDocument()
  })
})
