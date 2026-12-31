import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { connections, schema } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { useRelationsStore } from "@/features/relations/store"
import { makeKey, makeLinked } from "@/features/relations/test-data"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { appCommands } from "./commands/app-commands"
import { useCommandRegistry } from "./commands/registry"
import { Shell } from "./shell"
import { useUiStore } from "./ui-store"
import { useShortcuts } from "./use-shortcuts"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn(), setActive: vi.fn() },
  schema: { getSnapshot: vi.fn(), listDatabaseNames: vi.fn() },
  // Plain functions: resetting the mocks leaves them answering.
  tabs: { loadTabs: async () => [], saveTabs: async () => {} },
  appWindow: { titleBarDoubleClick: vi.fn() },
}))

function App() {
  useShortcuts()
  return <Shell />
}

const layer = () => screen.findByRole("dialog", { name: "Relations" })
const closed = () =>
  waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.list).mockResolvedValue([makeConnection()])
  vi.mocked(schema.listDatabaseNames).mockResolvedValue([])
  vi.mocked(schema.getSnapshot).mockResolvedValue(
    makeLinked(
      [
        {
          name: "public",
          tables: [
            { name: "orders" },
            { name: "users" },
            { name: "recent", kind: "view" },
          ],
        },
      ],
      [makeKey("orders.user_id > users.id")],
    ),
  )
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useConnectionStore.getState().select("uuid-1")
  useConnectionStore.getState().markActivated("uuid-1")
  useRelationsStore.setState({ target: null })
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useUiStore.setState({ ...useUiStore.getInitialState(), view: "app" }, true)
  useCommandRegistry.getState().register(appCommands)
})

// Through the commands: Shift+Cmd+P, then its name.
async function openLayer(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard("{Shift>}{Meta>}P{/Meta}{/Shift}")
  await screen.findByRole("option", { name: /Show on map/ })
  await user.keyboard("show on map{Enter}")
}

describe("Show on map", () => {
  it("opens from the commands, and gives the focus back to the editor", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)
    await user.keyboard("{Meta>}n{/Meta}")
    const editor = await waitFor(() => {
      const focused = document.activeElement
      expect(focused).toHaveClass("cm-content")
      return focused
    })

    await openLayer(user)
    expect(await layer()).toBeVisible()
    await user.keyboard("{Escape}")

    await closed()
    await waitFor(() => expect(editor).toHaveFocus())
  })

  it("opens from the menu of a table in the tree, not of a view", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)
    const menu = (target: HTMLElement) =>
      user.pointer({ keys: "[MouseRight]", target })
    await menu(await screen.findByRole("treeitem", { name: "recent" }))
    expect(screen.getByRole("menuitem", { name: "Copy name" })).toBeVisible()
    expect(screen.queryByRole("menuitem", { name: "Show on map" })).toBeNull()
    await user.keyboard("{Escape}")

    const row = screen.getByRole("treeitem", { name: "users" })
    await menu(row)
    await user.click(screen.getByRole("menuitem", { name: "Show on map" }))

    expect(
      within(await layer()).getByRole("button", { name: /^users, points to/ }),
    ).toHaveAttribute("aria-pressed", "true")
    // The first one lets go of the table.
    await user.keyboard("{Escape}{Escape}")

    await closed()
    await waitFor(() => expect(row).toHaveFocus())
    expect(document.body.style.pointerEvents).not.toBe("none")
  })

  it("opens from the structure of a table, on that table", async () => {
    const user = userEvent.setup()
    useTabsStore.getState().openTable({
      connectionId: "uuid-1",
      database: "",
      schema: "public",
      table: "users",
    })
    renderWithProviders(<App />)

    await user.click(await screen.findByRole("button", { name: "Show on map" }))

    expect(
      within(await layer()).getByRole("button", { name: /^users, points to/ }),
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("puts the focus in the editor of the tab it opens", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)
    await openLayer(user)
    await layer()
    await user.click(await screen.findByRole("button", { name: "List" }))
    await user.click(
      await screen.findByRole("button", {
        name: "orders.user_id",
      }),
    )

    await user.click(screen.getByRole("button", { name: "Open in SQL editor" }))

    await closed()
    // Past the moment in which a closing dialog gives the focus back.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(document.activeElement).toHaveClass("cm-content")
    expect(document.activeElement).toHaveTextContent("JOIN public.users")
  })
})
