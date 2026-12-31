import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppError, connections, schema, type Snapshot } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { runTab } from "@/features/sql/run-controller"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { RelationsLayer } from "./relations-layer"
import { activeTarget, useRelationsStore } from "./store"
import { makeKey, makeLinked } from "./test-data"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  schema: { getSnapshot: vi.fn() },
  connections: { list: vi.fn() },
}))
vi.mock("@/features/sql/run-controller", () => ({ runTab: vi.fn() }))

const names = (...list: string[]) => [
  { name: "public", tables: list.map((name) => ({ name })) },
]
const fans = Array.from({ length: 8 }, (_, i) => `fan_${i + 1}`)
const shop = makeLinked(names("users", "orders", "items", "tags", ...fans), [
  makeKey("orders.user_id > users.id", { onDelete: "restrict" }),
  makeKey("items.order_id > orders.id", {
    onDelete: "cascade",
    indexed: false,
  }),
  ...fans.map((f) => makeKey(`${f}.user_id > users.id`)),
])

function Opener() {
  return (
    <button
      onClick={() =>
        useRelationsStore
          .getState()
          .open({ connectionId: "uuid-1", database: "" })
      }
    >
      Open
    </button>
  )
}

async function open(snapshot: Snapshot = shop, table?: string) {
  vi.mocked(schema.getSnapshot).mockResolvedValue(snapshot)
  const user = userEvent.setup()
  renderWithProviders(
    <>
      <Opener />
      <RelationsLayer />
    </>,
  )
  if (table) {
    act(() =>
      useRelationsStore.getState().open({
        connectionId: "uuid-1",
        database: "",
        schema: "public",
        table,
      }),
    )
  } else {
    await user.click(screen.getByRole("button", { name: "Open" }))
  }
  // The map has its own tests.
  if (snapshot.foreignKeys.length > 0) {
    await user.click(await screen.findByRole("button", { name: "One table" }))
  }
  return user
}

const button = (name: string | RegExp) => screen.getByRole("button", { name })

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.list).mockResolvedValue([makeConnection()])
  useRelationsStore.setState({ target: null })
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
})

describe("One table", () => {
  it("shows the table asked for, with what it points to and what points to it", async () => {
    await open(shop, "orders")

    const out = await screen.findByRole("list", { name: "Points to 1" })
    expect(within(out).getByRole("button", { name: "users" })).toBeVisible()
    const into = screen.getByRole("list", { name: "Pointed at by 1" })
    expect(within(into).getByRole("button", { name: "items" })).toBeVisible()
    expect(
      await screen.findByText("12 tables, 10 links on Local"),
    ).toBeVisible()
  })

  it("starts on the table with the most links, six at first", async () => {
    const user = await open()

    const list = await screen.findByRole("list", { name: "Pointed at by 9" })
    expect(within(list).getAllByRole("listitem")).toHaveLength(6)
    await user.click(button("Show 3 more"))
    expect(within(list).getAllByRole("listitem")).toHaveLength(9)
    await user.click(button("Show fewer"))
    expect(within(list).getAllByRole("listitem")).toHaveLength(6)
  })

  it("moves to a table from the keyboard, and back", async () => {
    const user = await open(shop, "orders")
    await screen.findByRole("list", { name: "Points to 1" })

    button("users").focus()
    await user.keyboard("{Enter}")

    const users = screen
      .getAllByRole("heading", { name: "users" })
      .find((h) => h.tabIndex === -1)
    expect(users).toHaveFocus()
    await user.click(button("Back to orders"))

    expect(screen.getByText(/^Showing orders/)).toBeVisible()
    expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull()
  })

  it("finds a table by its name", async () => {
    const user = await open()
    const finder = await screen.findByRole("textbox", { name: "Find a table" })

    await user.type(finder, "zzz")
    expect(screen.getByRole("status")).toHaveTextContent(
      "No table has “zzz” in its name.",
    )
    await user.clear(finder)
    await user.type(finder, "tag{Enter}")

    expect(screen.getByText("tags does not point to any table.")).toBeVisible()
    expect(screen.getByText("No table points to tags.")).toBeVisible()
  })

  it("does not offer to move to the table it is on", async () => {
    await open(makeLinked(names("staff"), [makeKey("staff.boss > staff.id")]))

    expect(await screen.findAllByText("staff (itself)")).toHaveLength(2)
  })

  it("browses the rows of the table", async () => {
    const user = await open(shop, "orders")

    await user.click(await screen.findByRole("button", { name: "Browse rows" }))

    expect(screen.queryByRole("dialog")).toBeNull()
    expect(runTab).toHaveBeenCalledWith(
      expect.any(String),
      "uuid-1",
      'select * from "public"."orders" limit 100;',
      false,
      "",
    )
  })
})

describe("a link", () => {
  it("says what a delete does and that an index is missing", async () => {
    const user = await open(shop, "orders")
    await screen.findByRole("list", { name: "Pointed at by 1" })

    await user.click(button("order_id to id, link details"))

    expect(
      screen.getByRole("heading", { name: "items to orders" }),
    ).toHaveFocus()
    expect(
      screen.getByText(/also deletes the rows of items that point to it/),
    ).toBeVisible()
    expect(screen.getByText(/^No index on items\.order_id/)).toBeVisible()
  })

  it("opens its SELECT in the editor, without running it", async () => {
    const user = await open()
    await user.click(await screen.findByRole("button", { name: "List" }))
    await user.click(button("orders.user_id"))
    expect(screen.queryByText(/^No index/)).toBeNull()

    await user.click(button("Open in SQL editor"))

    const { tabs, activeTabId } = useTabsStore.getState()
    expect(tabs.find((t) => t.id === activeTabId)).toMatchObject({
      title: "orders and users",
      connectionId: "uuid-1",
      queryText: expect.stringContaining("JOIN public.users"),
    })
    expect(runTab).not.toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("closes with Escape before the layer does, and the focus goes back", async () => {
    const user = await open()
    await user.click(await screen.findByRole("button", { name: "List" }))
    const row = button("items.order_id")
    await user.click(row)

    await user.keyboard("{Escape}")

    expect(
      screen.queryByRole("heading", { name: "items to orders" }),
    ).toBeNull()
    expect(row).toHaveFocus()
    await user.keyboard("{Escape}")

    expect(screen.queryByRole("dialog")).toBeNull()
    await waitFor(() => expect(button("Open")).toHaveFocus())
  })
})

describe("List", () => {
  it("has a row for every link", async () => {
    const user = await open()
    await user.click(await screen.findByRole("button", { name: "List" }))

    expect(
      screen.getAllByRole("columnheader").map((h) => h.textContent),
    ).toEqual(["Column", "Points to", "On delete", "Indexed"])
    expect(screen.getAllByRole("row")).toHaveLength(11)
    expect(
      screen.getByRole("row", {
        name: "items.order_id orders.id cascade no",
      }),
    ).toBeVisible()
  })

  it("draws a long list in parts", async () => {
    const user = await open(
      makeLinked(
        names("a", "b"),
        Array.from({ length: 501 }, (_, i) => makeKey(`a.c${i} > b.id`)),
      ),
    )
    await user.click(await screen.findByRole("button", { name: "List" }))
    expect(screen.getAllByRole("row")).toHaveLength(501)

    await user.click(button("Show 1 more"))

    expect(screen.getAllByRole("row")).toHaveLength(502)
  })
})

describe("the states", () => {
  it("shows a skeleton, then an error that can be tried again", async () => {
    const user = userEvent.setup()
    let fail: (e: Error) => void = () => {}
    vi.mocked(schema.getSnapshot).mockReturnValueOnce(
      new Promise((_, reject) => (fail = reject)),
    )
    renderWithProviders(
      <>
        <Opener />
        <RelationsLayer />
      </>,
    )
    await user.click(button("Open"))
    expect(
      screen.getByRole("status", { name: "Reading the relations…" }),
    ).toBeVisible()

    act(() => fail(new AppError("PERMISSION_DENIED", "permission denied")))
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Could not read the relations")
    expect(alert).toHaveTextContent("permission denied")

    vi.mocked(schema.getSnapshot).mockResolvedValue(shop)
    await user.click(button("Try again"))

    expect(
      await screen.findByRole("list", { name: "Map of the linked tables" }),
    ).toBeVisible()
  })

  it("says when the database has no foreign keys", async () => {
    await open(makeLinked(names("a"), [], "analytics"))

    expect(
      await screen.findByText("No foreign keys in analytics"),
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "List" })).toBeNull()
  })

  it("starts elsewhere when the table asked for is gone", async () => {
    await open(shop, "dropped")

    expect(await screen.findByText(/^Showing users/)).toBeVisible()
  })

  it("leads from a partition to its table", async () => {
    const snapshot = makeLinked(names("users", "events", "events_1"), [
      makeKey("events.user_id > users.id"),
    ])
    snapshot.schemas[0].relations[2].parent = "events"
    const user = await open(snapshot, "events_1")

    expect(await screen.findByText(/events_1 is a partition/)).toBeVisible()
    await user.click(
      within(screen.getByText(/is a partition/)).getByRole("button"),
    )

    expect(screen.getByText(/^Showing events/)).toBeVisible()
  })
})

describe("activeTarget", () => {
  it("is the table of a structure tab, with the tab's own connection", () => {
    useConnectionStore.setState({ activeKey: "selected" })
    const table = {
      connectionId: "other",
      database: "shop",
      schema: "public",
      table: "orders",
    }
    useTabsStore.getState().openTable(table)

    expect(activeTarget()).toEqual(table)
  })

  it("is the database of a query tab, on the selected connection if it has none", () => {
    expect(activeTarget()).toBeNull()
    useConnectionStore.setState({ activeKey: "selected" })
    expect(activeTarget()).toEqual({ connectionId: "selected", database: "" })

    useTabsStore.getState().openTab({ connectionId: "own", database: "shop" })
    expect(activeTarget()).toEqual({ connectionId: "own", database: "shop" })
  })
})
