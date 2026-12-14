import { fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { connections, schema } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { useCommandRegistry } from "@/app/commands/registry"
import { useUiStore } from "@/app/ui-store"
import { makeConnection, makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import App from "./App"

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

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.list).mockResolvedValue([])
  vi.mocked(schema.getSnapshot).mockResolvedValue(makeSnapshot())
  vi.mocked(schema.listDatabaseNames).mockResolvedValue([])
  useCommandRegistry.setState({ commands: {} })
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useUiStore.setState(useUiStore.getInitialState(), true)
  // These tests drive the app, not the Welcome screen.
  useUiStore.setState({ view: "app" })
})

describe("App", () => {
  it("renders the shell with no connection", async () => {
    renderWithProviders(<App />)
    // The window shows once the saved tabs are loaded.
    await screen.findByRole("tab", { name: "Query 1" })

    expect(
      screen.getByRole("button", {
        name: /Search tables, queries and actions/,
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "SQL" })).toBeInTheDocument()
    expect(screen.getByText("Queries")).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Query 1" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^Run/ })).toBeVisible()
    expect(screen.getByText("Connections")).toBeInTheDocument()
    await waitFor(() => expect(connections.list).toHaveBeenCalled())
    expect(connections.setActive).not.toHaveBeenCalled()
    expect(schema.getSnapshot).not.toHaveBeenCalled()
  })

  it("Cmd+N opens a new query tab and makes it active", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)

    await user.keyboard("{Meta>}n{/Meta}")

    expect(await screen.findByRole("tab", { name: "Query 2" })).toBeVisible()
    expect(useTabsStore.getState().activeTabId).toBe("2")
  })

  // The real CodeMirror editor, with the keymap of the basic setup, has the
  // focus. CodeMirror calls preventDefault for the keys it binds and never stops
  // the event, so the window listener still hears Cmd+P and Cmd+N. (On macOS it
  // binds Ctrl+P and Ctrl+N, not Cmd+P and Cmd+N; a key it handled is skipped,
  // see use-shortcuts.test.tsx.)
  describe("with the focus in the SQL editor", () => {
    async function focusEditor() {
      renderWithProviders(<App />)
      // The window shows once the saved tabs are loaded.
      await screen.findByRole("tab", { name: "Query 1" })
      await waitFor(() => expect(connections.list).toHaveBeenCalled())
      const editor = document.querySelector<HTMLElement>(".cm-content")!
      expect(editor).not.toBeNull()
      editor.focus()
      expect(editor).toHaveFocus()
      return editor
    }

    it("Cmd+P opens the palette", async () => {
      const editor = await focusEditor()

      fireEvent.keyDown(editor, { key: "p", metaKey: true, cancelable: true })

      expect(useUiStore.getState().paletteOpen).toBe(true)
      expect(
        await screen.findByRole("dialog", { name: "Command palette" }),
      ).toBeInTheDocument()
    })

    it("Ctrl+P opens the palette", async () => {
      const editor = await focusEditor()

      fireEvent.keyDown(editor, { key: "p", ctrlKey: true, cancelable: true })

      expect(useUiStore.getState().paletteOpen).toBe(true)
    })

    it("Cmd+N adds a tab", async () => {
      const editor = await focusEditor()

      fireEvent.keyDown(editor, { key: "n", metaKey: true, cancelable: true })

      expect(useTabsStore.getState().tabs).toHaveLength(2)
    })

    it("typing in the editor is not taken for a shortcut", async () => {
      const editor = await focusEditor()

      fireEvent.keyDown(editor, { key: "p" })
      fireEvent.keyDown(editor, { key: "n" })

      expect(useUiStore.getState().paletteOpen).toBe(false)
      expect(useTabsStore.getState().tabs).toHaveLength(1)
    })
  })
})

describe("App views", () => {
  beforeEach(() => {
    useUiStore.setState({ view: "loading" })
  })

  it("shows neither Welcome nor the app before the list has answered", () => {
    vi.mocked(connections.list).mockReturnValue(new Promise(() => undefined))

    renderWithProviders(<App />)

    expect(screen.queryByText("Connect your first database")).toBeNull()
    expect(screen.queryByRole("button", { name: /^Run/ })).toBeNull()
  })

  it("shows Welcome, not the shell, when there is no saved connection", async () => {
    vi.mocked(connections.list).mockResolvedValue([])

    renderWithProviders(<App />)

    expect(
      await screen.findByText("Connect your first database"),
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Run/ })).toBeNull()
    expect(connections.setActive).not.toHaveBeenCalled()
  })

  it("opens the shell at once when there is a saved connection", async () => {
    vi.mocked(connections.list).mockResolvedValue([makeConnection()])
    vi.mocked(connections.setActive).mockResolvedValue(undefined)

    renderWithProviders(<App />)

    expect(
      await screen.findByRole("button", { name: /^Run/ }),
    ).toBeInTheDocument()
    expect(screen.queryByText("Connect your first database")).toBeNull()
  })
})
