import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppError, connections } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { toastError, toastSuccess } from "@/shared/toast"
import { makeConnection } from "@/test/fixtures"
import { createTestQueryClient, renderWithProviders } from "@/test/render"
import { ConnectionAddDialog } from "./connection-add-dialog"
import { ConnectionEditDialog } from "./connection-edit-dialog"
import { ConnectionListDialog } from "./connection-list-dialog"
import { useConnectionStore } from "./store"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: {
    list: vi.fn(),
    add: vi.fn(),
    update: vi.fn(),
    setActive: vi.fn(),
    remove: vi.fn(),
    duplicate: vi.fn(),
    test: vi.fn(),
    keychainAvailable: vi.fn(),
  },
}))
vi.mock("@/shared/toast", () => ({
  toastError: vi.fn(),
  toastFailure: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}))

const initialStore = useConnectionStore.getState()
const local = makeConnection({ uuid: "uuid-1", name: "Local" })
const staging = makeConnection({
  id: 2,
  uuid: "uuid-2",
  name: "Staging",
  host: "db.example.com",
  port: 6543,
})

beforeEach(() => {
  vi.resetAllMocks()
  useConnectionStore.setState(initialStore, true)
  vi.mocked(connections.list).mockResolvedValue([local, staging])
  vi.mocked(connections.add).mockResolvedValue(makeConnection())
  vi.mocked(connections.update).mockResolvedValue(undefined)
  vi.mocked(connections.setActive).mockResolvedValue(undefined)
  vi.mocked(connections.keychainAvailable).mockResolvedValue(true)
})

describe("ConnectionEditDialog", () => {
  async function openEditDialog(onUpdated?: () => void) {
    const user = userEvent.setup()
    renderWithProviders(
      <ConnectionEditDialog
        connection={local}
        onUpdated={onUpdated}
        dialogTrigger={<button>Edit</button>}
      />,
    )
    await user.click(screen.getByRole("button", { name: "Edit" }))
    return user
  }

  it("saves with the typed password as the second argument", async () => {
    const onUpdated = vi.fn()
    const user = await openEditDialog(onUpdated)

    await user.type(screen.getByLabelText("Password"), "s3cret")
    await user.click(screen.getByRole("button", { name: "Save changes" }))

    await waitFor(() => expect(connections.update).toHaveBeenCalledTimes(1))
    expect(connections.update).toHaveBeenCalledWith(
      expect.objectContaining({
        uuid: local.uuid,
        name: "Local",
        host: "localhost",
        port: 5432,
      }),
      { password: "s3cret", sshSecret: "" },
    )
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(
        "Connection updated",
        "Connection updated and reconnected successfully.",
      ),
    )
    expect(onUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ uuid: local.uuid }),
    )
  })

  it("sends an empty password when it is left blank, to keep the stored one", async () => {
    const user = await openEditDialog()

    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "placeholder",
      "Unchanged",
    )
    await user.click(screen.getByRole("button", { name: "Save changes" }))

    await waitFor(() =>
      expect(connections.update).toHaveBeenCalledWith(
        expect.objectContaining({ uuid: local.uuid }),
        { password: "", sshSecret: "" },
      ),
    )
  })

  it("shows the error when the update is rejected", async () => {
    const error = new AppError("AUTH_FAILED", "Password rejected")
    vi.mocked(connections.update).mockRejectedValue(error)
    const onUpdated = vi.fn()
    const user = await openEditDialog(onUpdated)

    await user.click(screen.getByRole("button", { name: "Save changes" }))

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(error, "Connection error"),
    )
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it("says under the password why it has to be typed again", async () => {
    const reason = "The address changed. Enter the password."
    vi.mocked(connections.update).mockRejectedValueOnce(
      new AppError("PASSWORD_REQUIRED", reason),
    )
    const user = await openEditDialog()

    await user.click(screen.getByRole("tab", { name: "Security" }))
    await user.click(screen.getByRole("button", { name: "Save changes" }))

    expect(await screen.findByText(reason)).toBeVisible()
    const password = screen.getByLabelText("Password")
    expect(password).toHaveFocus()
    expect(password).toBeInvalid()
    expect(toastError).not.toHaveBeenCalled()

    await user.type(password, "s3cret")
    await user.click(screen.getByRole("button", { name: "Save changes" }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
    expect(connections.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ uuid: local.uuid }),
      { password: "s3cret", sshSecret: "" },
    )
  })
})

describe("ConnectionAddDialog", () => {
  it("adds the connection with its password", async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <ConnectionAddDialog dialogTrigger={<button>New</button>} />,
    )
    await user.click(screen.getByRole("button", { name: "New" }))

    expect(screen.getByText("New connection")).toBeInTheDocument()
    expect(screen.getByText("Add a new connection.")).toBeInTheDocument()
    expect(screen.getByLabelText("Database")).toHaveAttribute(
      "placeholder",
      "postgres",
    )

    await user.type(screen.getByLabelText("Name"), "Prod")
    await user.type(screen.getByLabelText("Username"), "app")
    await user.type(screen.getByLabelText("Password"), "pw")
    await user.type(screen.getByLabelText("Host"), "db.example.com")
    // The port starts at 5432.
    await user.click(screen.getByRole("button", { name: "Add" }))

    await waitFor(() => expect(connections.add).toHaveBeenCalledTimes(1))
    expect(connections.add).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Prod",
        username: "app",
        host: "db.example.com",
        port: 5432,
        sslMode: "",
        savePassword: true,
      }),
      { password: "pw", sshSecret: "" },
    )
  })

  it("shows the error when the add is rejected", async () => {
    const error = new AppError("CONN_REFUSED", "Cannot reach the server")
    vi.mocked(connections.add).mockRejectedValue(error)
    const user = userEvent.setup()
    renderWithProviders(
      <ConnectionAddDialog dialogTrigger={<button>New</button>} />,
    )
    await user.click(screen.getByRole("button", { name: "New" }))
    await user.type(screen.getByLabelText("Host"), "db.example.com")
    await user.type(screen.getByLabelText("Username"), "app")
    await user.click(screen.getByRole("button", { name: "Add" }))

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        error,
        "Uh oh! Something went wrong.",
      ),
    )
  })
})

async function openConnections() {
  const user = userEvent.setup()
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.connections, [local, staging])
  renderWithProviders(
    <ConnectionListDialog dialogTrigger={<button>Connections</button>} />,
    { queryClient },
  )
  await user.click(screen.getByRole("button", { name: "Connections" }))
  return user
}

const row = (name: string) =>
  within(screen.getByRole("dialog", { name: "Connections" })).getByRole(
    "button",
    { name },
  )

describe("ConnectionListDialog", () => {
  const closed = () =>
    waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  const activeKey = () => useConnectionStore.getState().activeKey

  it("shows the connection clicked, and opens it with Connect through the store", async () => {
    const user = await openConnections()

    await user.click(row("Staging"))
    expect(screen.getByText(/@db\.example\.com:6543/)).toBeInTheDocument()
    expect(activeKey()).toBeNull()

    await user.click(screen.getByRole("button", { name: "Connect" }))

    expect(activeKey()).toBe("uuid-2")
    expect(connections.setActive).not.toHaveBeenCalled()
    await closed()
  })

  it("opens a connection with a double-click", async () => {
    const user = await openConnections()

    await user.dblClick(row("Staging"))

    expect(activeKey()).toBe("uuid-2")
    await closed()
  })

  it("groups by environment, and the arrows and Enter work from the search", async () => {
    const user = await openConnections()
    const search = screen.getByLabelText("Search connections")
    expect(search).toHaveFocus()
    expect(
      within(screen.getByRole("group", { name: "Remote" })).getByText(
        "Staging",
      ),
    ).toBeInTheDocument()

    await user.keyboard("{ArrowDown}")
    expect(row("Staging")).toHaveAttribute("aria-current", "true")
    await user.keyboard("{ArrowUp}")
    expect(row("Local")).toHaveAttribute("aria-current", "true")

    await user.keyboard("EXAMPLE.com")
    expect(screen.queryByRole("button", { name: "Local" })).toBeNull()
    await user.keyboard("{Enter}")

    expect(activeKey()).toBe("uuid-2")
    await closed()
  })

  it("says when no connection matches", async () => {
    const user = await openConnections()

    await user.keyboard("zzz{Enter}")

    expect(screen.getByText("No connection matches.")).toBeInTheDocument()
    expect(activeKey()).toBeNull()
  })

  it("asks for the password again when that is what the connection waits for", async () => {
    useConnectionStore.setState({
      activeKey: "uuid-1",
      passwordKey: "uuid-1",
      passwordOpen: false,
    })
    const user = await openConnections()

    await user.click(screen.getByRole("button", { name: "Connect" }))

    expect(useConnectionStore.getState().passwordOpen).toBe(true)
  })
})

describe("deleting a connection from the list", () => {
  async function openList() {
    const user = await openConnections()
    await user.click(row("Staging"))
    await user.click(screen.getByRole("button", { name: "Delete Staging" }))
    return user
  }

  it("asks first, with the focus on Cancel", async () => {
    await openList()

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete Staging?",
    })
    expect(dialog).toHaveTextContent("Delete Staging?")
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus()
    expect(connections.remove).not.toHaveBeenCalled()
  })

  it("Cancel keeps the connection", async () => {
    const user = await openList()

    await user.click(await screen.findByRole("button", { name: "Cancel" }))

    expect(connections.remove).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(
        screen.queryByRole("alertdialog", { name: "Delete Staging?" }),
      ).toBeNull(),
    )
  })

  it("Delete removes it by uuid and closes the question", async () => {
    // After the delete, the list is read again without it.
    vi.mocked(connections.remove).mockImplementation(async () => {
      vi.mocked(connections.list).mockResolvedValue([local])
    })
    const user = await openList()

    await user.click(await screen.findByRole("button", { name: "Delete" }))

    await waitFor(() =>
      expect(connections.remove).toHaveBeenCalledWith("uuid-2"),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("alertdialog", { name: "Delete Staging?" }),
      ).toBeNull(),
    )
    expect(screen.queryByText("Staging")).toBeNull()
  })
})

describe("testing and duplicating from the list", () => {
  it("says it is testing, then that the connection works, without selecting it", async () => {
    let finish: () => void = () => undefined
    vi.mocked(connections.test).mockReturnValue(
      new Promise<void>((resolve) => (finish = resolve)),
    )
    const user = await openConnections()

    await user.click(row("Staging"))
    await user.click(screen.getByRole("button", { name: "Test Staging" }))

    expect(connections.test).toHaveBeenCalledWith("uuid-2")
    expect(await screen.findByText("Testing…")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Test Staging" })).toBeDisabled()
    finish()
    expect(await screen.findByText("Connection works")).toBeInTheDocument()
    expect(useConnectionStore.getState().activeKey).toBeNull()
  })

  it.each([
    [new AppError("CONN_REFUSED", "server is down"), "server is down"],
    [
      new AppError("PASSWORD_REQUIRED", "password required"),
      "Open it once to enter its password, then test it.",
    ],
    [
      new AppError("SSH_SECRET_REQUIRED", "secret required"),
      "Open it once to enter its SSH password or passphrase, then test it.",
    ],
  ])(
    "shows a failure in the window, not as a toast (%s)",
    async (error, text) => {
      vi.mocked(connections.test).mockRejectedValue(error)
      const user = await openConnections()

      await user.click(screen.getByRole("button", { name: "Test Local" }))

      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(toastError).not.toHaveBeenCalled()
    },
  )

  it("duplicates by uuid and shows the copy", async () => {
    const copy = makeConnection({ id: 3, uuid: "uuid-3", name: "Local copy" })
    vi.mocked(connections.duplicate).mockImplementation(async () => {
      vi.mocked(connections.list).mockResolvedValue([local, staging, copy])
      return copy
    })
    const user = await openConnections()

    await user.click(screen.getByRole("button", { name: "Duplicate Local" }))

    expect(connections.duplicate).toHaveBeenCalledWith("uuid-1")
    // It is picked, so its name is also at the right.
    expect(
      await screen.findByRole("heading", { name: "Local copy" }),
    ).toBeInTheDocument()
    expect(row("Local copy")).toHaveAttribute("aria-current", "true")
  })
})

describe("the dialogs controlled from outside", () => {
  it("ConnectionListDialog shows what `open` says and reports every change", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.connections, [local, staging])
    const { rerender } = renderWithProviders(
      <ConnectionListDialog
        dialogTrigger={<button>Connections</button>}
        open={false}
        onOpenChange={onOpenChange}
      />,
      { queryClient },
    )

    // The trigger asks to open, but the parent decides.
    await user.click(screen.getByRole("button", { name: "Connections" }))
    expect(onOpenChange).toHaveBeenCalledWith(true)
    expect(screen.queryByText("Staging")).toBeNull()

    rerender(
      <ConnectionListDialog
        dialogTrigger={<button>Connections</button>}
        open
        onOpenChange={onOpenChange}
      />,
    )
    expect(await screen.findByText("Staging")).toBeInTheDocument()

    await user.keyboard("{Escape}")
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })

  it("ConnectionAddDialog opens without a trigger when `open` is true", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    renderWithProviders(
      <ConnectionAddDialog open onOpenChange={onOpenChange} />,
    )

    expect(
      await screen.findByRole("dialog", { name: "New connection" }),
    ).toBeInTheDocument()

    await user.keyboard("{Escape}")
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("ConnectionAddDialog stays closed when `open` is false", () => {
    renderWithProviders(<ConnectionAddDialog open={false} />)

    expect(screen.queryByRole("dialog")).toBeNull()
  })
})
