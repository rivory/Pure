import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { schema } from "@/api"
import { makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { StructureView } from "./structure-view"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  schema: { getSnapshot: vi.fn() },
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
            definition: "SELECT id\n   FROM orders\n  WHERE open",
          },
        ],
      },
    ]),
  )
})

describe("the structure of a table", () => {
  it("lists its columns, and writes it as CREATE TABLE", async () => {
    const user = userEvent.setup()
    renderWithProviders(<StructureView target={target} />)

    expect(
      await screen.findByRole("region", { name: "Columns" }),
    ).toHaveTextContent("note")
    await user.click(screen.getByRole("button", { name: "DDL" }))

    expect(screen.getByText(/CREATE TABLE public\.orders/)).toBeInTheDocument()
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
