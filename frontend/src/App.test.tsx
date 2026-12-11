import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { connections, schema } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { useUiStore } from "@/app/ui-store"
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

describe("App", () => {
  it("renders the shell with no connection", async () => {
    renderWithProviders(<App />)

    expect(
      screen.getByRole("button", {
        name: /Search tables, queries and actions/,
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "SQL" })).toBeInTheDocument()
    expect(screen.getByText("Queries")).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Query 1" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Run Query" })).toBeVisible()
    expect(screen.getByText("Connections")).toBeInTheDocument()
    await waitFor(() => expect(connections.list).toHaveBeenCalled())
    expect(connections.setActive).not.toHaveBeenCalled()
    expect(schema.listDatabases).not.toHaveBeenCalled()
  })

  it("Cmd+T opens a new query tab and makes it active", async () => {
    const user = userEvent.setup()
    renderWithProviders(<App />)

    await user.keyboard("{Meta>}t{/Meta}")

    expect(await screen.findByRole("tab", { name: "Query 2" })).toBeVisible()
    expect(useTabsStore.getState().activeTabId).toBe("2")
  })
})
