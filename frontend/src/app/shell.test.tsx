import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppError, connections, schema } from "@/api"
import {
  useActivateConnection,
  useAutoSelectFirst,
} from "@/features/connections/queries"
import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeConnection, makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { Shell } from "./shell"
import { useUiStore } from "./ui-store"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: {
    list: vi.fn(),
    add: vi.fn(),
    update: vi.fn(),
    setActive: vi.fn(),
  },
  schema: { getSnapshot: vi.fn(), listDatabaseNames: vi.fn() },
  // Plain functions: resetting the mocks leaves them answering.
  tabs: { loadTabs: async () => [], saveTabs: async () => {} },
  appWindow: { titleBarDoubleClick: vi.fn() },
}))

// What App.tsx does around the shell: select a connection and activate it.
function ConnectedShell() {
  useAutoSelectFirst()
  useActivateConnection()
  return <Shell />
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.list).mockResolvedValue([])
  vi.mocked(schema.getSnapshot).mockResolvedValue(makeSnapshot())
  vi.mocked(schema.listDatabaseNames).mockResolvedValue([])
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useUiStore.setState(useUiStore.getInitialState(), true)
})

describe("Shell", () => {
  it("has the banner, a named navigation and the main landmark", async () => {
    renderWithProviders(<Shell />)

    expect(screen.getByRole("banner")).toBeInTheDocument()
    expect(screen.getByRole("navigation", { name: "Database" })).toBeVisible()
    const main = screen.getByRole("main")
    expect(main).toHaveAttribute("id", "main")
    expect(main).toHaveAttribute("tabindex", "-1")
    await waitFor(() => expect(connections.list).toHaveBeenCalled())
  })

  it("keeps the tab picker and the tabs inside the main landmark", () => {
    renderWithProviders(<Shell />)

    const main = screen.getByRole("main")
    expect(main).toContainElement(screen.getByRole("tab", { name: "Query 1" }))
    expect(main).toContainElement(screen.getByRole("combobox"))
  })

  it("the skip link is the first tab stop and moves the focus to main", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Shell />)

    await user.tab()
    const skip = screen.getByRole("link", { name: "Skip to content" })
    expect(skip).toHaveFocus()

    await user.keyboard("{Enter}")

    expect(screen.getByRole("main")).toHaveFocus()
  })

  it("the second tab stop is in the top bar, the SQL segment", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Shell />)

    await user.tab()
    await user.tab()

    expect(screen.getByRole("button", { name: "SQL" })).toHaveFocus()
  })

  it("Cmd+B collapses and expands the sidebar", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Shell />)
    expect(useUiStore.getState().sidebarOpen).toBe(true)

    await user.keyboard("{Meta>}b{/Meta}")
    expect(useUiStore.getState().sidebarOpen).toBe(false)
    expect(document.querySelector("[data-state=collapsed]")).not.toBeNull()

    await user.keyboard("{Meta>}b{/Meta}")
    expect(useUiStore.getState().sidebarOpen).toBe(true)
    expect(document.querySelector("[data-state=expanded]")).not.toBeNull()
  })

  it("the sidebar trigger and the rail still toggle it", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Shell />)
    const trigger = document.querySelector("[data-sidebar=trigger]")
    const rail = document.querySelector("[data-sidebar=rail]")

    await user.click(trigger!)
    expect(useUiStore.getState().sidebarOpen).toBe(false)

    await user.click(rail!)
    expect(useUiStore.getState().sidebarOpen).toBe(true)
  })

  it("asks for the password of a connection the backend does not know, and offers it again after Cancel", async () => {
    vi.mocked(connections.list).mockResolvedValue([
      makeConnection({ uuid: "uuid-1", name: "Local" }),
    ])
    vi.mocked(connections.setActive).mockRejectedValue(
      new AppError("PASSWORD_REQUIRED", "password required"),
    )
    const user = userEvent.setup()
    renderWithProviders(<ConnectedShell />)

    expect(
      await screen.findByRole("dialog", { name: "Enter the password" }),
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Enter password" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Cancel" }))
    await user.click(
      await screen.findByRole("button", { name: "Enter password" }),
    )

    expect(
      await screen.findByRole("dialog", { name: "Enter the password" }),
    ).toBeVisible()
  })
})
