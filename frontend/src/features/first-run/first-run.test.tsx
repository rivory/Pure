import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppError, connections, model, schema } from "@/api"
import { useCommandRegistry } from "@/app/commands/registry"
import { useUiStore } from "@/app/ui-store"
import { useShortcuts } from "@/app/use-shortcuts"
import { useConnectionStore } from "@/features/connections/store"
import { queryKeys } from "@/shared/lib/query-keys"
import {
  toastError,
  toastFailure,
  toastInfo,
  toastSuccess,
} from "@/shared/toast"
import { makeConnection } from "@/test/fixtures"
import { createTestQueryClient, renderWithProviders } from "@/test/render"
import { FirstRun } from "./first-run"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: {
    list: vi.fn(),
    add: vi.fn(),
    setActive: vi.fn(),
    keychainAvailable: vi.fn(),
    chooseCertificate: vi.fn(),
    describeCertificate: vi.fn(),
  },
  schema: { listDatabases: vi.fn() },
  appWindow: { titleBarDoubleClick: vi.fn() },
}))
vi.mock("@/shared/toast", () => ({
  toastError: vi.fn(),
  toastFailure: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}))

const saved = makeConnection({
  uuid: "uuid-new",
  name: "shop@db.example.com",
  host: "db.example.com",
})

beforeEach(() => {
  vi.resetAllMocks()
  useCommandRegistry.setState({ commands: {} })
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useUiStore.setState(useUiStore.getInitialState(), true)
  useUiStore.setState({ view: "first-run" })
  vi.mocked(connections.keychainAvailable).mockResolvedValue(true)
  vi.mocked(connections.add).mockResolvedValue(saved)
  vi.mocked(connections.setActive).mockResolvedValue(undefined)
  vi.mocked(schema.listDatabases).mockResolvedValue([
    model.Database.createFrom({ Name: "shop", Tables: [] }),
    model.Database.createFrom({ Name: "postgres", Tables: [] }),
  ])
})

function Wrapper() {
  useShortcuts()
  return <FirstRun />
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Host"), "db.example.com")
  await user.type(screen.getByLabelText("Username"), "app")
  await user.type(screen.getByLabelText("Password"), "pw")
  await user.click(screen.getByRole("button", { name: "Connect" }))
}

function renderFirstRun() {
  const queryClient = createTestQueryClient()
  const user = userEvent.setup()
  renderWithProviders(<Wrapper />, { queryClient })
  return { user, queryClient }
}

describe("FirstRun", () => {
  it("welcomes the user with the form", () => {
    renderFirstRun()

    expect(
      screen.getByRole("heading", { name: "Welcome to pureSQL" }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Host")).toBeVisible()
    expect(screen.getByLabelText("Connection URL")).toBeVisible()
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled()
  })

  it("goes through connecting to ready, then opens the app on the new connection", async () => {
    const { user, queryClient } = renderFirstRun()

    await fillAndSubmit(user)

    expect(
      await screen.findByRole("heading", { name: "Connected" }),
    ).toBeInTheDocument()
    expect(
      screen.getByText("shop@db.example.com has 2 databases."),
    ).toBeInTheDocument()
    expect(connections.add).toHaveBeenCalledTimes(1)
    expect(connections.add).toHaveBeenCalledWith(
      expect.objectContaining({ host: "db.example.com", username: "app" }),
      "pw",
    )
    expect(connections.setActive).toHaveBeenCalledWith(saved)
    // What the first run learned is in the cache for the app.
    expect(queryClient.getQueryData(queryKeys.connections)).toEqual([saved])
    expect(
      queryClient.getQueryData(queryKeys.databases("uuid-new")),
    ).toHaveLength(2)
    // The view does not move before the user says so.
    expect(useUiStore.getState().view).toBe("first-run")

    await user.click(screen.getByRole("button", { name: "Open pureSQL" }))

    expect(useUiStore.getState().view).toBe("app")
    expect(useConnectionStore.getState()).toMatchObject({
      activeKey: "uuid-new",
      activatedKey: "uuid-new",
    })
  })

  it("shows what it is doing while it connects, and cannot be submitted twice", async () => {
    let finish: (c: model.Connection) => void = () => undefined
    vi.mocked(connections.add).mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    )
    const { user } = renderFirstRun()

    await fillAndSubmit(user)

    expect(
      await screen.findByText("Testing the connection to db.example.com…"),
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull()
    expect(connections.add).toHaveBeenCalledTimes(1)
    finish(saved)
    await screen.findByRole("heading", { name: "Connected" })
  })

  it("shows the real error when the connection is refused, and Back keeps what was typed", async () => {
    vi.mocked(connections.add).mockRejectedValue(
      new AppError(
        "AUTH_FAILED",
        "password authentication failed for user app",
      ),
    )
    const { user } = renderFirstRun()

    await fillAndSubmit(user)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Could not connect")
    expect(alert).toHaveTextContent(
      "password authentication failed for user app",
    )
    expect(alert).toHaveTextContent("Check the user name and the password.")
    expect(connections.setActive).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Back to the form" }))

    expect(screen.getByLabelText("Host")).toBeVisible()
    expect(screen.getByLabelText("Host")).toHaveValue("db.example.com")
    expect(screen.getByLabelText("Username")).toHaveValue("app")
    expect(screen.getByLabelText("Password")).toHaveValue("pw")
    await waitFor(() => expect(screen.getByLabelText("Host")).toHaveFocus())
  })

  it("shows the TLS message of the backend as it is, without repeating its advice", async () => {
    const message =
      "The server does not accept encrypted connections. In Advanced, set the SSL mode to Prefer encryption (or No encryption) and try again."
    vi.mocked(connections.add).mockRejectedValue(new AppError("TLS", message))
    const { user } = renderFirstRun()

    await fillAndSubmit(user)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(message)
    expect(alert).not.toHaveTextContent("Check the SSL mode")
  })

  it("points to the SSL settings for another TLS error", async () => {
    vi.mocked(connections.add).mockRejectedValue(
      new AppError("TLS", "x509: certificate signed by unknown authority"),
    )
    const { user } = renderFirstRun()

    await fillAndSubmit(user)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Check the SSL mode and the root certificate in Advanced.",
    )
  })

  it("keeps a saved connection from being added twice: a later failure offers Try again, not the form", async () => {
    vi.mocked(schema.listDatabases).mockRejectedValueOnce(
      new AppError("CONN_REFUSED", "connection reset"),
    )
    const { user } = renderFirstRun()

    await fillAndSubmit(user)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Connected, but the next step failed")
    expect(alert).toHaveTextContent("connection reset")
    expect(
      screen.queryByRole("button", { name: "Back to the form" }),
    ).toBeNull()

    await user.click(screen.getByRole("button", { name: "Try again" }))

    expect(
      await screen.findByRole("heading", { name: "Connected" }),
    ).toBeInTheDocument()
    expect(connections.add).toHaveBeenCalledTimes(1)
    expect(connections.setActive).toHaveBeenCalledTimes(2)
  })

  it("opens the app from a late failure without marking the connection activated", async () => {
    vi.mocked(connections.setActive).mockRejectedValue(
      new AppError("INTERNAL", "pool failed"),
    )
    const { user } = renderFirstRun()

    await fillAndSubmit(user)
    await screen.findByRole("alert")
    await user.click(screen.getByRole("button", { name: "Open the app" }))

    expect(useUiStore.getState().view).toBe("app")
    expect(useConnectionStore.getState()).toMatchObject({
      activeKey: "uuid-new",
      activatedKey: null,
    })
  })

  it("shows no toast, whatever happens", async () => {
    vi.mocked(connections.add).mockRejectedValueOnce(
      new AppError("CONN_REFUSED", "refused"),
    )
    const { user } = renderFirstRun()
    await fillAndSubmit(user)
    await screen.findByRole("alert")
    await user.click(screen.getByRole("button", { name: "Back to the form" }))
    await user.click(screen.getByRole("button", { name: "Connect" }))
    await screen.findByRole("heading", { name: "Connected" })

    for (const toast of [toastError, toastFailure, toastInfo, toastSuccess]) {
      expect(toast).not.toHaveBeenCalled()
    }
  })

  it("says so when the server has no databases", async () => {
    vi.mocked(schema.listDatabases).mockResolvedValue(
      null as unknown as Array<model.Database>,
    )
    const { user } = renderFirstRun()

    await fillAndSubmit(user)

    expect(
      await screen.findByText(/has no databases you can see/),
    ).toBeInTheDocument()
  })

  it("keeps the palette closed, and opens Settings with Cmd+,", async () => {
    const { user } = renderFirstRun()

    await user.keyboard("{Meta>}k{/Meta}")
    expect(useUiStore.getState().paletteOpen).toBe(false)

    await user.keyboard("{Meta>}t{/Meta}") // New tab: not registered here
    await user.keyboard("{Meta>},{/Meta}")
    expect(await screen.findByText("Settings")).toBeInTheDocument()
    expect(useUiStore.getState().settingsOpen).toBe(true)
    expect(Object.keys(useCommandRegistry.getState().commands).sort()).toEqual([
      "view.settings",
      "view.theme",
    ])
  })
})
