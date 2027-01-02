import { act, fireEvent, screen, waitFor } from "@testing-library/react"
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
import { useAppCommands } from "./commands/app-commands"
import { Shell } from "./shell"
import { runMenuCommand } from "./use-app-menu"
import { useShortcuts } from "./use-shortcuts"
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

// With its commands and their keys, as App.tsx has them.
function ShellWithKeys() {
  useAppCommands()
  useShortcuts()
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

  it("keeps the tabs inside the main landmark", () => {
    renderWithProviders(<Shell />)

    const main = screen.getByRole("main")
    expect(main).toContainElement(screen.getByRole("tab", { name: "Query 1" }))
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
    useUiStore.setState({ view: "app" })
    renderWithProviders(<ShellWithKeys />)
    expect(useUiStore.getState().sidebarOpen).toBe(true)

    await user.keyboard("{Meta>}b{/Meta}")
    expect(useUiStore.getState().sidebarOpen).toBe(false)
    expect(document.querySelector("[data-state=collapsed]")).not.toBeNull()

    await user.keyboard("{Meta>}b{/Meta}")
    expect(useUiStore.getState().sidebarOpen).toBe(true)
    expect(document.querySelector("[data-state=expanded]")).not.toBeNull()
  })

  it("leaves the sidebar alone when the editor took Ctrl+B, or while it is held", () => {
    useUiStore.setState({ view: "app" })
    renderWithProviders(<ShellWithKeys />)
    const main = screen.getByRole("main")

    // On macOS the SQL editor goes back one character with it.
    const take = (e: Event) => e.preventDefault()
    main.addEventListener("keydown", take)
    fireEvent.keyDown(main, { key: "b", ctrlKey: true })
    main.removeEventListener("keydown", take)
    expect(useUiStore.getState().sidebarOpen).toBe(true)

    fireEvent.keyDown(main, { key: "b", metaKey: true, repeat: true })
    expect(useUiStore.getState().sidebarOpen).toBe(true)
  })

  it("Cmd+B is taken from the menu bar of macOS, whose item toggles once too", () => {
    useUiStore.setState({ view: "app" })
    renderWithProviders(<ShellWithKeys />)

    // The menu gets a key only when the page did not take it.
    const left = fireEvent.keyDown(window, {
      key: "b",
      metaKey: true,
      cancelable: true,
    })
    expect(left).toBe(false)
    expect(useUiStore.getState().sidebarOpen).toBe(false)

    act(() => runMenuCommand("view.sidebar"))
    expect(useUiStore.getState().sidebarOpen).toBe(true)
  })

  it("Ctrl+B opens the sheet of a window zoomed until it is narrow", async () => {
    vi.stubGlobal("innerWidth", 640)
    useUiStore.setState({ view: "app" })
    renderWithProviders(<ShellWithKeys />)
    expect(screen.queryByRole("navigation", { name: "Database" })).toBeNull()

    fireEvent.keyDown(window, { key: "b", ctrlKey: true })

    expect(
      await screen.findByRole("navigation", { name: "Database" }),
    ).toBeInTheDocument()
    expect(useUiStore.getState().sidebarOpen).toBe(true)
    vi.unstubAllGlobals()
  })

  it("the rail toggles the sidebar", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Shell />)
    const rail = document.querySelector("[data-sidebar=rail]")

    await user.click(rail!)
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
