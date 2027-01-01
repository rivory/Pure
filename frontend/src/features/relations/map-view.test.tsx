import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { connections, schema, type Snapshot } from "@/api"
import { runTab } from "@/features/sql/run-controller"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { RelationsLayer } from "./relations-layer"
import { useRelationsStore } from "./store"
import { makeKey, makeLinked } from "./test-data"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  schema: { getSnapshot: vi.fn() },
  connections: { list: vi.fn() },
}))
vi.mock("@/features/sql/run-controller", () => ({ runTab: vi.fn() }))

const tables = (...names: string[]) => [
  { name: "public", tables: names.map((name) => ({ name })) },
]
const shop = makeLinked(
  tables("users", "orders", "items", "products", "reviews", "tags"),
  [
    makeKey("orders.user_id > users.id"),
    makeKey("items.order_id > orders.id"),
    makeKey("items.product_id > products.id"),
    makeKey("reviews.user_id > users.id"),
    makeKey("reviews.product_id > products.id"),
  ],
)
// A chain of tables, each pointing to the one before it.
const chain = (count: number) => {
  const names = Array.from({ length: count }, (_, i) => `t${i}`)
  return makeLinked(
    tables(...names, "alone"),
    names.slice(1).map((name, i) => makeKey(`${name}.up > t${i}.id`)),
  )
}

async function open(snapshot: Snapshot = shop, table?: string) {
  vi.mocked(schema.getSnapshot).mockResolvedValue(snapshot)
  renderWithProviders(<RelationsLayer />)
  act(() =>
    useRelationsStore.getState().open({
      connectionId: "uuid-1",
      database: "",
      ...(table ? { schema: "public", table } : {}),
    }),
  )
  await screen.findByRole("button", { name: "Map" })
  return userEvent.setup()
}

const button = (name: string | RegExp) => screen.getByRole("button", { name })
const card = (name: string) => button(new RegExp(`^${name}, points to`))
const map = () =>
  screen.queryByRole("list", { name: "Map of the linked tables" })
const drawnTables = () =>
  within(map()!)
    .getAllByRole("button")
    .map((b) => b.title)
    .sort()
const field = (name: string) => screen.getByRole("combobox", { name })
const line = (name: string) => document.querySelector(`[data-link="${name}"]`)!
const pressed = () =>
  within(map()!)
    .getAllByRole("button")
    .filter((b) => b.getAttribute("aria-pressed") === "true")
    .map((b) => b.title)

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.list).mockResolvedValue([makeConnection()])
  useRelationsStore.setState({ target: null })
  useTabsStore.setState(useTabsStore.getInitialState(), true)
})

describe("Map", () => {
  it("draws the linked tables, and says how many are left out", async () => {
    await open()

    expect(button("Map")).toHaveAttribute("aria-pressed", "true")
    expect(drawnTables()).toEqual([
      "items",
      "orders",
      "products",
      "reviews",
      "users",
    ])
    expect(document.querySelectorAll("[data-link]")).toHaveLength(5)
    expect(
      screen.getByText("1 table without links is not drawn."),
    ).toBeVisible()
    expect(button("users, points to 0, pointed at by 2")).toBeVisible()
  })

  it("sends a dot along every line, and only the lit ones when picked", async () => {
    const user = await open()
    const dots = () => [...document.querySelectorAll(".map-flow")]
    const lines = document.querySelectorAll("[data-link]").length
    expect(dots()).toHaveLength(lines)
    expect(dots().filter((d) => d.matches(".invisible"))).toHaveLength(0)

    await user.click(card("orders"))
    const hidden = dots().filter((d) => d.matches(".invisible")).length
    expect(hidden).toBeGreaterThan(0)
    expect(hidden).toBeLessThan(lines)
  })

  it("starts on the table asked for", async () => {
    await open(shop, "orders")

    expect(pressed()).toEqual(["orders"])
    expect(screen.getByRole("list", { name: "Pointed at by 1" })).toBeVisible()
  })

  it("starts with One table for a table without links", async () => {
    await open(shop, "tags")

    expect(screen.getByText("tags does not point to any table.")).toBeVisible()
  })

  it("picks a table with a click, and lets go with a click beside it", async () => {
    const user = await open()

    await user.click(card("orders"))
    expect(pressed()).toEqual(["orders"])
    expect(screen.getByRole("heading", { name: "orders" })).toBeVisible()

    await user.click(map()!)
    expect(pressed()).toEqual([])
    expect(screen.getByRole("dialog")).toBeVisible()
  })

  it("shows the picked table in One table too", async () => {
    const user = await open()
    await user.click(card("items"))
    await user.click(button("One table"))

    expect(screen.getByText(/^Showing items/)).toBeVisible()
  })

  it("shows a link with a click on it", async () => {
    const user = await open()

    await user.click(line("items_order_id_fkey"))

    expect(
      screen.getByRole("heading", { name: "items to orders" }),
    ).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(card("items")).toHaveFocus()
    expect(screen.getByRole("dialog")).toBeVisible()
  })

  it("works from the keyboard", async () => {
    const user = await open()
    // One stop for Tab, then the arrows.
    const stops = within(map()!)
      .getAllByRole("button")
      .filter((b) => b.tabIndex === 0)
    expect(stops).toHaveLength(1)

    act(() => card("users").focus())
    await user.keyboard("{ArrowRight}")
    expect(["orders", "reviews"]).toContain(
      (document.activeElement as HTMLElement).title,
    )
    await user.keyboard("{ArrowLeft}")
    expect(card("users")).toHaveFocus()
    await user.keyboard("{ArrowLeft}")
    expect(card("users")).toHaveFocus()

    await user.keyboard("{Enter}")
    expect(pressed()).toEqual(["users"])
    const list = screen.getByRole("list", { name: "Pointed at by 2" })
    const link = within(list).getByRole("button", { name: /^orders/ })
    link.focus()
    await user.keyboard("{Enter}")
    expect(
      screen.getByRole("heading", { name: "orders to users" }),
    ).toHaveFocus()

    await user.keyboard("{Escape}")
    expect(link).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(pressed()).toEqual([])
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("draws 40 linked tables, not 41", async () => {
    await open(chain(40))
    expect(drawnTables()).toHaveLength(40)
  })

  it("offers the other views above 40 linked tables", async () => {
    const user = await open(chain(41))
    expect(screen.getByText(/^Showing t/)).toBeVisible()

    await user.click(button("Map"))
    expect(
      screen.getByText("41 linked tables are too many to draw"),
    ).toBeVisible()
    expect(map()).toBeNull()

    await user.click(screen.getAllByRole("button", { name: "List" })[1])
    expect(screen.getAllByRole("row")).toHaveLength(41)
  })
})

describe("the path finder", () => {
  async function choose(
    user: ReturnType<typeof userEvent.setup>,
    name: string,
    table: string,
  ) {
    await user.click(field(name))
    await user.keyboard(`${table}{Enter}`)
  }

  it("shows the paths between two tables and opens the SQL without running it", async () => {
    const user = await open()
    await choose(user, "From", "users")
    await choose(user, "To", "prod")

    const paths = within(screen.getByRole("list", { name: "Paths" }))
    expect(paths.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "2 steps through reviews",
      "3 steps through orders, items",
    ])
    await user.click(paths.getAllByRole("button")[1])
    await user.click(button("Open in SQL editor"))

    const { tabs, activeTabId } = useTabsStore.getState()
    expect(tabs.find((t) => t.id === activeTabId)).toMatchObject({
      title: "users and products",
      queryText: expect.stringContaining("JOIN public.items"),
    })
    expect(runTab).not.toHaveBeenCalled()
  })

  it("starts from the table that is picked", async () => {
    const user = await open(shop, "users")
    await user.click(button("Find a path"))

    expect(field("From")).toHaveValue("users")
    expect(field("To")).toHaveFocus()
    await user.keyboard("orders{Enter}")

    expect(
      screen.getByRole("heading", { name: "users to orders" }),
    ).toBeVisible()
    expect(button("1 step, linked directly")).toBeVisible()
    await user.click(button("Close the path"))
    expect(field("From")).toHaveValue("")
  })

  it("says when there is no path, and when both tables are the same", async () => {
    const user = await open()
    await choose(user, "From", "users")
    await choose(user, "To", "tags")
    expect(screen.getByRole("status")).toHaveTextContent(
      "No path. No chain of foreign keys links users and tags",
    )
    expect(
      screen.queryByRole("button", { name: "Open in SQL editor" }),
    ).toBeNull()

    await choose(user, "To", "users")
    expect(screen.getByRole("status")).toHaveTextContent(
      "Pick two different tables.",
    )
  })

  it("closes its list with Escape, and nothing else", async () => {
    const user = await open()
    await choose(user, "From", "users")
    await user.click(field("To"))
    expect(screen.getAllByRole("option")).toHaveLength(6)
    await user.keyboard("{ArrowDown}{ArrowUp}{ArrowUp}")
    expect(screen.getAllByRole("option").at(-1)).toHaveAttribute(
      "aria-selected",
      "true",
    )

    await user.keyboard("{Escape}")
    expect(screen.queryByRole("listbox")).toBeNull()
    expect(field("From")).toHaveValue("users")
    await user.keyboard("{Escape}")
    expect(field("From")).toHaveValue("")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("draws only the path in a large database", async () => {
    const user = await open(chain(60), "t5")
    await user.click(button("Find a path"))
    await user.keyboard("t8{Enter}")
    expect(drawnTables()).toEqual(["t5", "t6", "t7", "t8"])

    // A table opens in One table, and the path is still there after.
    await user.click(card("t6"))
    expect(screen.getByText(/^Showing t6/)).toBeVisible()
    await user.click(button("Map"))
    expect(drawnTables()).toHaveLength(4)

    await choose(user, "To", "t59")
    expect(screen.getByText(/^This path passes 55 tables/)).toBeVisible()
    expect(button("Open in SQL editor")).toBeVisible()
  })
})
