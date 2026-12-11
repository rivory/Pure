import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { connections, schema } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { useMotionStore } from "@/features/settings/motion-store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { renderWithProviders } from "@/test/render"
import { appCommands } from "./commands/app-commands"
import { useCommandRegistry } from "./commands/registry"
import { Shell } from "./shell"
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
  schema: { listDatabases: vi.fn() },
  appWindow: { titleBarDoubleClick: vi.fn() },
}))

function App() {
  useShortcuts()
  return <Shell />
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.list).mockResolvedValue([])
  vi.mocked(schema.listDatabases).mockResolvedValue([])
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useUiStore.setState(useUiStore.getInitialState(), true)
  useMotionStore.setState({ motion: "system" })
  useCommandRegistry.getState().register(appCommands)
})

describe("Settings", () => {
  it("opens from the sidebar, changes the motion and gives the focus back", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)
    const button = screen.getByRole("button", { name: "Settings" })

    await user.click(button)
    await user.click(screen.getByRole("radio", { name: "Reduced" }))

    expect(useMotionStore.getState().motion).toBe("reduced")
    expect(document.documentElement.dataset.motion).toBe("reduced")

    await user.keyboard("{Escape}")

    await waitFor(() => expect(button).toHaveFocus())
  })

  it("opens with Cmd+,", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)

    await user.keyboard("{Meta>},{/Meta}")

    expect(screen.getByRole("dialog", { name: "Settings" })).toBeVisible()
    expect(document.activeElement).toBeChecked()
  })
})

describe("Query tabs from the keyboard", () => {
  const editorHasFocus = () =>
    !!document.activeElement?.classList.contains("cm-content")

  it("focuses the editor of a new tab, not of the first one", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)
    expect(editorHasFocus()).toBe(false)

    await user.keyboard("{Meta>}t{/Meta}")

    await waitFor(() => expect(editorHasFocus()).toBe(true))
    expect(useTabsStore.getState().focusTabId).toBeNull()
  })

  it("reaches the close button of a tab with Tab and closes it", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)
    await user.click(screen.getByRole("button", { name: "New query tab" }))

    screen.getByRole("tab", { name: "Query 2" }).focus()
    const close = screen.getByRole("button", { name: "Close Query 2" })
    await user.tab()
    if (document.activeElement !== close) await user.tab()
    expect(close).toHaveFocus()
    await user.keyboard("{Enter}")

    expect(screen.queryByRole("tab", { name: "Query 2" })).toBeNull()
  })
})
