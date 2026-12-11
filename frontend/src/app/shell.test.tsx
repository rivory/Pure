import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { connections, schema } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "@/features/sql/tabs-store"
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
  schema: { listDatabases: vi.fn() },
  appWindow: { titleBarDoubleClick: vi.fn() },
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.list).mockResolvedValue([])
  vi.mocked(schema.listDatabases).mockResolvedValue([])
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
})
