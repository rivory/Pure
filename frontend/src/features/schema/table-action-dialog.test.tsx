import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  AppError,
  connections,
  query,
  schema,
  tableActions,
  type TableAction,
} from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeConnection, makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { toastInfo, toastSuccess } from "@/shared/toast"
import { useExpandStore } from "./expand-store"
import { SchemaTree } from "./schema-tree"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn() },
  schema: { getSnapshot: vi.fn() },
  tableActions: { sql: vi.fn(), run: vi.fn(), cancel: vi.fn() },
}))
vi.mock("@/shared/toast", () => ({
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}))

const DONE = { done: true, dependents: [], message: "" }
const tables = [
  { name: "orders" },
  { name: "sessions" },
  { name: "visits", kind: "partitioned" },
  { name: "recent", kind: "view" },
  { name: "monthly", kind: "matview" },
]
const snapshotOf = (shown: typeof tables) =>
  makeSnapshot(
    [
      {
        name: "app",
        tables: shown,
        objects: [{ name: "f", kind: "sequence" }],
      },
      { name: "pg_catalog", system: true, tables: [{ name: "pg_class" }] },
    ],
    "shop",
  )

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(560)
  vi.spyOn(query, "newRunId").mockReturnValue("run-1")
  useConnectionStore.setState(useConnectionStore.getInitialState())
  useConnectionStore.setState({ activeKey: "a", activatedKey: "a" })
  useExpandStore.setState(useExpandStore.getInitialState())
  vi.mocked(schema.getSnapshot).mockResolvedValue(snapshotOf(tables))
  vi.mocked(tableActions.sql).mockImplementation(async (s: TableAction) => {
    if (s.newName === "bad") throw new AppError("VALIDATION", "Not this name.")
    return `${s.action} ${s.schema}.${s.name}${s.newName && ` to ${s.newName}`}${s.dependents.length ? " CASCADE" : ""};`
  })
  vi.mocked(tableActions.run).mockResolvedValue(DONE)
})

const setup = async (options: Parameters<typeof makeConnection>[0] = {}) => {
  vi.mocked(connections.list).mockResolvedValue([
    makeConnection({ uuid: "a", name: "Shop", ...options }),
  ])
  renderWithProviders(<SchemaTree database="" />)
  await screen.findByRole("treeitem", { name: "orders" })
  return userEvent.setup()
}
type User = ReturnType<typeof userEvent.setup>

const menuOf = async (user: User, name: string) => {
  await user.pointer({
    keys: "[MouseRight]",
    target: screen.getByRole("treeitem", { name }),
  })
  return screen.findByRole("menu")
}
const ask = async (user: User, name: string, item: string) => {
  const menu = await menuOf(user, name)
  await user.click(within(menu).getByRole("menuitem", { name: item }))
  const dialog = await screen.findByRole("alertdialog")
  return within(dialog)
}
const button = (name: string) => screen.getByRole("button", { name })
const items = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((i) => i.textContent)
    .filter((t) => t?.endsWith("…"))
const sent = () => vi.mocked(tableActions.run).mock.calls.at(-1)![1]

describe("the menu", () => {
  it.each([
    ["orders", ["Rename…", "Empty table…", "Drop…"]],
    ["visits", ["Rename…", "Empty table…", "Drop…"]],
    ["recent", ["Rename…", "Drop…"]],
    ["monthly", ["Rename…", "Refresh data…", "Drop…"]],
    ["f", []],
  ])("offers on %s what can be done with it", async (name, want) => {
    const user = await setup()
    expect(items(await menuOf(user, name))).toEqual(want)
  })

  it("offers nothing in a system schema", async () => {
    useExpandStore.setState({
      showSystem: true,
      schema: { "a|": "pg_catalog" },
    })
    vi.mocked(connections.list).mockResolvedValue([
      makeConnection({ uuid: "a" }),
    ])
    renderWithProviders(<SchemaTree database="" />)
    await screen.findByRole("treeitem", { name: "pg_class" })
    expect(items(await menuOf(userEvent.setup(), "pg_class"))).toEqual([])
  })

  it("says why nothing can be done on a read-only connection", async () => {
    const user = await setup({ readOnly: true })
    const menu = await menuOf(user, "orders")
    for (const name of ["Rename…", "Empty table…", "Drop…"]) {
      const item = within(menu).getByRole("menuitem", { name })
      expect(item).toHaveAttribute("aria-disabled", "true")
      expect(item).toHaveAccessibleDescription("This connection is read only")
    }
  })
})

describe("the dialog", () => {
  it("drops a table, and starts on Cancel", async () => {
    const user = await setup()
    useTabsStore.getState().openTab({
      connectionId: "a",
      database: "",
      queryText: "select * from app.sessions",
    })
    const { tabs } = useTabsStore.getState()
    const dialog = await ask(user, "sessions", "Drop…")

    expect(button("Cancel")).toHaveFocus()
    expect(dialog.getByText("This drops the table sessions")).toBeVisible()
    for (const word of ["app", "sessions", "shop", "Shop"])
      expect(dialog.getByText(word)).toBeVisible()
    await dialog.findByText("drop app.sessions;")
    await user.type(dialog.getByRole("textbox"), "sessions")

    vi.mocked(schema.getSnapshot).mockResolvedValue(
      snapshotOf(tables.filter((t) => t.name !== "sessions")),
    )
    await user.click(button("Drop the table"))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(sent()).toEqual({
      connectionUuid: "a",
      database: "",
      action: "drop",
      oid: 2,
      kind: "table",
      schema: "app",
      name: "sessions",
      newName: "",
      dependents: [],
      confirmed: false,
    })
    expect(toastSuccess).toHaveBeenCalledWith("Dropped sessions.")
    expect(schema.getSnapshot).toHaveBeenLastCalledWith("a", "", true)
    expect(screen.queryByRole("treeitem", { name: "sessions" })).toBeNull()
    // The keyboard goes on from the next row.
    expect(screen.getByRole("treeitem", { name: "visits" })).toHaveFocus()
    expect(useTabsStore.getState().tabs).toEqual(tabs)
  })

  it("does nothing when it is cancelled", async () => {
    const user = await setup()
    await ask(user, "orders", "Drop…")
    await user.keyboard("{Enter}")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(tableActions.run).not.toHaveBeenCalled()
    expect(screen.getByRole("treeitem", { name: "orders" })).toHaveFocus()
  })

  it.each([
    ["sessions", "Empty table…", "Empty the table", "empty", true],
    ["visits", "Drop…", "Drop the table", "drop", false],
  ])(
    "needs the name of %s: %s",
    async (name, item, confirm, action, production) => {
      const user = await setup({ production })
      const dialog = await ask(user, name, item)
      await dialog.findByText(`${action} app.${name};`)
      expect(button("Cancel")).toHaveFocus()
      const field = dialog.getByRole("textbox", {
        name: `Type ${name} to confirm`,
      })

      await user.type(field, `${name.slice(0, -1)}{Enter}`)
      expect(button(confirm)).toBeDisabled()
      expect(tableActions.run).not.toHaveBeenCalled()

      await user.type(field, name.slice(-1))
      await user.click(button(confirm))
      await waitFor(() => expect(tableActions.run).toHaveBeenCalled())
      expect(sent()).toMatchObject({ action, confirmed: production })
    },
  )

  it("renames, once the name can be given", async () => {
    const user = await setup()
    const dialog = await ask(user, "orders", "Rename…")
    const field = dialog.getByRole("textbox", { name: "New name" })
    expect(field).toHaveFocus()

    await user.keyboard("bad")
    await dialog.findByText("Not this name.")
    expect(button("Rename")).toBeDisabled()

    await user.clear(field)
    await user.type(field, "purchases")
    await dialog.findByText("rename app.orders to purchases;")
    vi.mocked(schema.getSnapshot).mockResolvedValue(
      snapshotOf([...tables.slice(1), { name: "purchases" }]),
    )
    await user.keyboard("{Enter}")

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(toastSuccess).toHaveBeenCalledWith("Renamed orders to purchases.")
    expect(screen.getByRole("treeitem", { name: "purchases" })).toHaveFocus()
  })

  it("refreshes a materialized view", async () => {
    const user = await setup()
    const dialog = await ask(user, "monthly", "Refresh data…")
    await dialog.findByText("refresh app.monthly;")
    await user.click(button("Refresh"))
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Refreshed monthly."),
    )
    expect(sent()).toMatchObject({ action: "refresh", kind: "matview" })
  })

  it("asks for CASCADE apart, with what goes as well", async () => {
    const user = await setup({ production: true })
    const first = ["view app.recent depends on table app.orders"]
    const more = [...first, "view app.top depends on view app.recent"]
    vi.mocked(tableActions.run)
      .mockResolvedValueOnce({
        done: false,
        dependents: first,
        message: "cannot drop table orders because other objects depend on it.",
      })
      .mockResolvedValueOnce({ done: false, dependents: more, message: "no." })
    const dialog = await ask(user, "orders", "Drop…")
    await dialog.findByText("drop app.orders;")
    await user.type(dialog.getByRole("textbox"), "orders{Enter}")

    await dialog.findByText("Other objects depend on orders")
    expect(dialog.getByText(/because other objects depend on it/)).toBeVisible()
    expect(dialog.getByText(first[0])).toBeVisible()
    await waitFor(() => expect(button("Cancel")).toHaveFocus())
    expect(
      screen.queryByRole("button", { name: "Drop all of these" }),
    ).toBeNull()

    await user.click(button("Use CASCADE…"))
    await dialog.findByText("drop app.orders CASCADE;")
    expect(dialog.getByText(first[0])).toBeVisible()
    await waitFor(() => expect(button("Cancel")).toHaveFocus())
    // The name is asked for again.
    expect(button("Drop all of these")).toBeDisabled()
    await user.type(dialog.getByRole("textbox"), "orders{Enter}")
    await waitFor(() => expect(tableActions.run).toHaveBeenCalledTimes(2))
    expect(sent().dependents).toEqual(first)

    // Another one came in between, so nothing was dropped and it is asked again.
    await dialog.findByText(more[1])
    await user.click(button("Use CASCADE…"))
    await dialog.findByText("drop app.orders CASCADE;")
    await user.type(dialog.getByRole("textbox"), "orders{Enter}")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(sent().dependents).toEqual(more)
  })

  it("keeps the dialog and says why it failed", async () => {
    const user = await setup()
    vi.mocked(tableActions.run).mockRejectedValueOnce(
      new AppError("BUSY", "One of your tabs is using it."),
    )
    const dialog = await ask(user, "orders", "Empty table…")
    await dialog.findByText("empty app.orders;")
    await user.type(dialog.getByRole("textbox"), "orders")
    await user.click(button("Empty the table"))
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "One of your tabs is using it.",
    )
    await user.click(button("Empty the table"))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  })

  it("does not try again on another table, and reads the tree", async () => {
    const user = await setup()
    vi.mocked(tableActions.run).mockRejectedValueOnce(
      new AppError("CONFLICT", "It was created again."),
    )
    const dialog = await ask(user, "orders", "Drop…")
    await dialog.findByText("drop app.orders;")
    await user.type(dialog.getByRole("textbox"), "orders")
    await user.click(button("Drop the table"))
    await dialog.findByText("It was created again.")
    expect(button("Drop the table")).toBeDisabled()
    expect(schema.getSnapshot).toHaveBeenLastCalledWith("a", "", true)
  })

  it("asks for the name again when the connection turns out to be production", async () => {
    const user = await setup()
    vi.mocked(tableActions.run).mockRejectedValueOnce(
      new AppError(
        "CONFIRM_PRODUCTION",
        "This writes to a production database.",
      ),
    )
    const dialog = await ask(user, "orders", "Drop…")
    await dialog.findByText("drop app.orders;")
    await user.type(dialog.getByRole("textbox"), "orders")
    await user.click(button("Drop the table"))
    await waitFor(() => expect(dialog.getByRole("textbox")).toHaveValue(""))
    expect(button("Drop the table")).toBeDisabled()
    await user.type(dialog.getByRole("textbox"), "orders")
    await waitFor(() => expect(button("Drop the table")).toBeEnabled())
    await user.click(button("Drop the table"))
    await waitFor(() => expect(tableActions.run).toHaveBeenCalledTimes(2))
    expect(sent().confirmed).toBe(true)
  })

  it("can be cancelled while it runs", async () => {
    const user = await setup()
    let stop = () => {}
    vi.mocked(tableActions.run).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          stop = () => reject(new AppError("CANCELLED", "Cancelled."))
        }),
    )
    vi.mocked(tableActions.cancel).mockImplementation(async () => stop())
    const dialog = await ask(user, "orders", "Drop…")
    await dialog.findByText("drop app.orders;")
    await user.type(dialog.getByRole("textbox"), "orders")
    await user.click(button("Drop the table"))
    expect(button("Dropping…")).toBeDisabled()
    await waitFor(() => expect(button("Cancel")).toHaveFocus())

    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(tableActions.cancel).toHaveBeenCalledWith("run-1")
    expect(toastInfo).toHaveBeenCalledWith("Cancelled. Nothing was changed.")
  })
})
