import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppError, connections, model, schema } from "@/api"
import { useCommandRegistry } from "@/app/commands/registry"
import { useUiStore } from "@/app/ui-store"
import { useShortcuts } from "@/app/use-shortcuts"
import { useMotionStore } from "@/features/settings/motion-store"
import { useConnectionStore } from "@/features/connections/store"
import { queryKeys } from "@/shared/lib/query-keys"
import {
  toastError,
  toastFailure,
  toastInfo,
  toastSuccess,
} from "@/shared/toast"
import { makeConnection, makeSnapshot } from "@/test/fixtures"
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
    trustSSHHost: vi.fn(),
  },
  schema: { getSnapshot: vi.fn() },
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
  database: "shop",
})

beforeEach(() => {
  vi.resetAllMocks()
  useCommandRegistry.setState({ commands: {} })
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
  useUiStore.setState(useUiStore.getInitialState(), true)
  useUiStore.setState({ view: "first-run" })
  // No pause between the steps in tests.
  useMotionStore.setState({ level: "off" })
  vi.mocked(connections.keychainAvailable).mockResolvedValue(true)
  vi.mocked(connections.add).mockResolvedValue(saved)
  vi.mocked(connections.setActive).mockResolvedValue(undefined)
  vi.mocked(schema.getSnapshot).mockResolvedValue(
    makeSnapshot([
      { name: "public", tables: [{ name: "orders" }, { name: "users" }] },
      { name: "pg_catalog", system: true, tables: [{ name: "pg_class" }] },
    ]),
  )
})

function Wrapper() {
  useShortcuts()
  return <FirstRun />
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /^Add a connection/ }))
  await user.type(screen.getByLabelText("Host"), "db.example.com")
  await user.type(screen.getByLabelText("Username"), "app")
  await user.type(screen.getByLabelText("Password"), "pw")
  await user.click(screen.getByRole("button", { name: /^Connect/ }))
}

function renderFirstRun() {
  const queryClient = createTestQueryClient()
  const user = userEvent.setup()
  renderWithProviders(<Wrapper />, { queryClient })
  return { user, queryClient }
}

describe("FirstRun", () => {
  it("welcomes the user, and the Add button leads to the details form", async () => {
    const { user } = renderFirstRun()

    expect(
      screen.getByRole("heading", { name: "Connect your first database" }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Host")).not.toBeVisible()

    await user.click(screen.getByRole("button", { name: /^Add a connection/ }))

    expect(
      screen.getByRole("heading", { name: "Where is your database?" }),
    ).toBeVisible()
    expect(screen.getByLabelText("Host")).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText("Host")).toHaveFocus())
    expect(screen.getByRole("button", { name: /^Connect/ })).toBeEnabled()
  })

  it("skips to a quiet page and comes back with Add", async () => {
    const { user } = renderFirstRun()

    await user.click(screen.getByRole("button", { name: "Skip for now" }))
    expect(
      screen.getByRole("heading", { name: "Nothing to query yet" }),
    ).toBeInTheDocument()
    expect(useUiStore.getState().view).toBe("first-run")

    await user.click(screen.getByRole("button", { name: /^Add a connection/ }))
    expect(screen.getByLabelText("Host")).toBeVisible()
  })

  it("opens the details with Cmd+N, and Back returns to Welcome", async () => {
    const { user } = renderFirstRun()

    await user.keyboard("{Meta>}n{/Meta}")
    expect(screen.getByLabelText("Host")).toBeVisible()

    await user.click(screen.getByRole("button", { name: "Back" }))
    expect(
      screen.getByRole("heading", { name: "Connect your first database" }),
    ).toBeInTheDocument()
  })

  it("fills the sample connection", async () => {
    const { user } = renderFirstRun()
    await user.click(screen.getByRole("button", { name: /^Add a connection/ }))

    await user.click(screen.getByRole("button", { name: "Fill an example" }))

    expect(screen.getByLabelText("Host")).toHaveValue("localhost")
    expect(screen.getByLabelText("Database")).toHaveValue("shop")
  })

  it("goes through connecting to ready, then opens the app on the new connection", async () => {
    const { user, queryClient } = renderFirstRun()

    await fillAndSubmit(user)

    expect(
      await screen.findByRole("heading", {
        name: "shop@db.example.com is ready",
      }),
    ).toBeInTheDocument()
    expect(screen.getByText("orders")).toBeInTheDocument()
    expect(screen.getByText("users")).toBeInTheDocument()
    expect(connections.add).toHaveBeenCalledTimes(1)
    expect(connections.add).toHaveBeenCalledWith(
      expect.objectContaining({ host: "db.example.com", username: "app" }),
      { password: "pw", sshSecret: "" },
    )
    expect(connections.setActive).toHaveBeenCalledWith(saved)
    // What the first run learned is in the cache for the app.
    expect(queryClient.getQueryData(queryKeys.connections)).toEqual([saved])
    expect(
      queryClient.getQueryData(queryKeys.snapshot("uuid-new", "")),
    ).toMatchObject({ database: "postgres" })
    expect(schema.getSnapshot).toHaveBeenCalledWith("uuid-new", "")
    // The view does not move before the user says so.
    expect(useUiStore.getState().view).toBe("first-run")

    await user.click(screen.getByRole("button", { name: "Start now" }))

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
      await screen.findByText("Find db.example.com and sign in as app"),
    ).toBeInTheDocument()
    expect(screen.getByText("Gives up after 10 seconds")).toBeInTheDocument()
    expect(connections.add).toHaveBeenCalledTimes(1)
    finish(saved)
    await screen.findByRole("heading", { name: "shop@db.example.com is ready" })
  })

  it("cancels with Esc and keeps what was typed", async () => {
    vi.mocked(connections.add).mockReturnValue(new Promise(() => undefined))
    const { user } = renderFirstRun()
    await fillAndSubmit(user)
    await screen.findByText("Connecting")

    await user.keyboard("{Escape}")

    expect(screen.getByLabelText("Host")).toBeVisible()
    expect(screen.getByLabelText("Host")).toHaveValue("db.example.com")
  })

  it("says the password failed, and Check the password keeps what was typed", async () => {
    vi.mocked(connections.add).mockRejectedValue(
      new AppError(
        "AUTH_FAILED",
        "password authentication failed for user app",
      ),
    )
    const { user } = renderFirstRun()

    await fillAndSubmit(user)

    expect(
      await screen.findByRole("heading", { name: "Could not sign in" }),
    ).toBeInTheDocument()
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "password authentication failed for user app",
    )
    expect(alert).toHaveTextContent("Check the user name and the password.")
    expect(connections.setActive).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "Check the password" }))

    expect(screen.getByLabelText("Host")).toHaveValue("db.example.com")
    expect(screen.getByLabelText("Username")).toHaveValue("app")
    expect(screen.getByLabelText("Password")).toHaveValue("pw")
    expect(
      screen.getByText(/The server refused this password/),
    ).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText("Password")).toHaveFocus())
  })

  it("Start over returns to Welcome", async () => {
    vi.mocked(connections.add).mockRejectedValue(
      new AppError("CONN_REFUSED", "refused"),
    )
    const { user } = renderFirstRun()
    await fillAndSubmit(user)
    await screen.findByRole("alert")

    await user.click(screen.getByRole("button", { name: "Start over" }))

    expect(
      screen.getByRole("heading", { name: "Connect your first database" }),
    ).toBeInTheDocument()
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
    vi.mocked(schema.getSnapshot).mockRejectedValueOnce(
      new AppError("CONN_REFUSED", "connection reset"),
    )
    const { user } = renderFirstRun()

    await fillAndSubmit(user)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("connection reset")
    expect(
      screen.getByRole("heading", {
        name: "Connected, but the next step failed",
      }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Back to the form" }),
    ).toBeNull()

    await user.click(screen.getByRole("button", { name: "Try again" }))

    expect(
      await screen.findByRole("heading", {
        name: "shop@db.example.com is ready",
      }),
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
    await user.click(screen.getByRole("button", { name: /^Connect/ }))
    await screen.findByRole("heading", { name: "shop@db.example.com is ready" })

    for (const toast of [toastError, toastFailure, toastInfo, toastSuccess]) {
      expect(toast).not.toHaveBeenCalled()
    }
  })

  describe("through an SSH tunnel", () => {
    async function submitWithSSH(user: ReturnType<typeof userEvent.setup>) {
      await user.click(
        screen.getByRole("button", { name: /^Add a connection/ }),
      )
      await user.type(screen.getByLabelText("Host"), "db.internal")
      await user.type(screen.getByLabelText("Username"), "app")
      await user.click(screen.getByRole("button", { name: "Advanced" }))
      await user.click(screen.getByLabelText(/^Connect through an SSH tunnel/))
      await user.type(screen.getByLabelText("SSH host"), "bastion")
      await user.type(screen.getByLabelText("SSH user"), "me")
      await user.click(screen.getByRole("button", { name: /^Connect/ }))
    }
    const unknown = new AppError("SSH_HOST_UNKNOWN", "First connection", {
      sshHost: {
        address: "bastion:22",
        keyType: "ssh-ed25519",
        fingerprint: "SHA256:abc",
      },
    })

    it("asks about the key of a new server, then goes on", async () => {
      vi.mocked(connections.add)
        .mockRejectedValueOnce(unknown)
        .mockResolvedValueOnce(saved)
      const { user } = renderFirstRun()
      await submitWithSSH(user)

      expect(
        await screen.findByRole("dialog", {
          name: "First connection to bastion:22",
        }),
      ).toHaveTextContent("SHA256:abc")
      expect(
        screen.getByText("Find db.internal through bastion and sign in as app"),
      ).toBeInTheDocument()
      expect(screen.getByText("Gives up after 20 seconds")).toBeInTheDocument()
      await user.click(
        screen.getByRole("button", { name: "Trust and connect" }),
      )

      await screen.findByRole("heading", { name: /is ready/ })
      expect(connections.trustSSHHost).toHaveBeenCalledWith(
        "bastion:22",
        "SHA256:abc",
      )
    })

    it("goes back to the form when the user does not trust it", async () => {
      vi.mocked(connections.add).mockRejectedValue(unknown)
      const { user } = renderFirstRun()
      await submitWithSSH(user)
      const dialog = await screen.findByRole("dialog")

      await user.click(within(dialog).getByRole("button", { name: "Cancel" }))

      await waitFor(() =>
        expect(screen.getByLabelText("Host")).toHaveValue("db.internal"),
      )
      expect(screen.getByLabelText("Host")).toBeVisible()
      expect(screen.getByLabelText("SSH host")).toHaveValue("bastion")
      expect(connections.trustSSHHost).not.toHaveBeenCalled()
      expect(connections.add).toHaveBeenCalledTimes(1)
    })

    it("points to Advanced when the SSH server refuses the sign-in", async () => {
      vi.mocked(connections.add).mockRejectedValue(
        new AppError("SSH_AUTH_FAILED", "The SSH server refused the keys."),
      )
      const { user } = renderFirstRun()
      await submitWithSSH(user)

      const alert = await screen.findByRole("alert")
      expect(alert).toHaveTextContent("The SSH server refused the keys.")
      expect(alert).toHaveTextContent("The SSH settings are in Advanced.")
      await user.click(screen.getByRole("button", { name: "Back to the form" }))
      expect(screen.getByLabelText("SSH host")).toHaveValue("bastion")
    })
  })

  it("says so when the server has no tables", async () => {
    vi.mocked(schema.getSnapshot).mockResolvedValue(
      makeSnapshot([{ name: "public" }]),
    )
    const { user } = renderFirstRun()

    await fillAndSubmit(user)

    expect(
      await screen.findByText(/There are no tables yet/),
    ).toBeInTheDocument()
  })

  it("keeps the palette closed, and opens Settings with Cmd+,", async () => {
    const { user } = renderFirstRun()

    await user.keyboard("{Meta>}p{/Meta}")
    expect(useUiStore.getState().paletteOpen).toBe(false)

    await user.keyboard("{Meta>}n{/Meta}") // New tab: not registered here
    await user.keyboard("{Meta>},{/Meta}")
    expect(await screen.findByText("Settings")).toBeInTheDocument()
    expect(useUiStore.getState().settingsOpen).toBe(true)
    expect(Object.keys(useCommandRegistry.getState().commands).sort()).toEqual([
      "view.settings",
      "view.theme",
    ])
  })
})
