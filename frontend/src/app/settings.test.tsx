import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { connections, schema } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { useMotionStore } from "@/features/settings/motion-store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { appCommands } from "./commands/app-commands"
import { formatShortcut } from "./commands/shortcut"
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
  schema: { getSnapshot: vi.fn(), listDatabaseNames: vi.fn() },
  // Plain functions: resetting the mocks leaves them answering.
  tabs: { loadTabs: async () => [], saveTabs: async () => {} },
  appWindow: { titleBarDoubleClick: vi.fn() },
}))

function App() {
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
  useMotionStore.setState({ motion: "system" })
  useCommandRegistry.getState().register(appCommands)
})

describe("Settings", () => {
  it("opens from the sidebar, changes the motion and gives the focus back", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)
    const button = screen.getByRole("button", { name: "Settings" })

    await user.click(button)
    await user.click(screen.getByRole("radio", { name: /^Calm/ }))

    expect(useMotionStore.getState().motion).toBe("calm")
    expect(document.documentElement.dataset.motion).toBe("calm")

    await user.keyboard("{Escape}")

    await waitFor(() => expect(button).toHaveFocus())
  })

  it("opens with Cmd+,", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)

    await user.keyboard("{Meta>},{/Meta}")

    expect(screen.getByRole("dialog", { name: "Settings" })).toBeVisible()
    expect(screen.getByRole("button", { name: "General" })).toHaveFocus()
  })

  it("lists the shortcuts, one for each key that runs a command", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)
    await user.keyboard("{Meta>},{/Meta}")

    await user.click(screen.getByRole("button", { name: "Shortcuts" }))

    const shown = screen
      .getByRole("dialog", { name: "Settings" })
      .textContent.replace(/\s/g, "")
    for (const { shortcut } of appCommands)
      if (shortcut)
        expect(shown).toContain(formatShortcut(shortcut).replace(/\s/g, ""))
    expect(screen.queryByRole("radio")).toBeNull()
  })
})

describe("Query tabs from the keyboard", () => {
  const editorHasFocus = () =>
    !!document.activeElement?.classList.contains("cm-content")

  it("focuses the editor of a new tab, not of the first one", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)
    expect(editorHasFocus()).toBe(false)

    await user.keyboard("{Meta>}n{/Meta}")

    await waitFor(() => expect(editorHasFocus()).toBe(true))
    expect(useTabsStore.getState().focusTabId).toBeNull()
  })

  it("reaches the close button of a tab with Tab and closes it", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)
    await user.click(screen.getByRole("button", { name: "New tab" }))

    screen.getByRole("tab", { name: "Query 2" }).focus()
    const close = screen.getByRole("button", { name: "Close Query 2" })
    await user.tab()
    if (document.activeElement !== close) await user.tab()
    expect(close).toHaveFocus()
    await user.keyboard("{Enter}")

    expect(screen.queryByRole("tab", { name: "Query 2" })).toBeNull()
  })
})
