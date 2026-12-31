import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppError, connections } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { toastError } from "@/shared/toast"
import { makeConnection } from "@/test/fixtures"
import { createTestQueryClient, renderWithProviders } from "@/test/render"
import { PasswordPromptDialog } from "./password-prompt-dialog"
import { useConnectionStore } from "./store"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { connect: vi.fn(), list: vi.fn(), trustSSHHost: vi.fn() },
}))
vi.mock("@/shared/toast", () => ({ toastError: vi.fn() }))

const initialStore = useConnectionStore.getState()
const local = makeConnection({ uuid: "uuid-1", name: "Local", username: "app" })
const other = makeConnection({ id: 2, uuid: "uuid-2", name: "Other" })

function renderPrompt() {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.connections, [local, other])
  renderWithProviders(<PasswordPromptDialog />, { queryClient })
}

function askForPassword(key = "uuid-1") {
  act(() => {
    useConnectionStore.getState().select(key)
    useConnectionStore.getState().requestPassword(key)
  })
}

const dialog = () => screen.findByRole("dialog", { name: "Enter the password" })
const field = () => screen.getByLabelText("Password")

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.list).mockResolvedValue([local, other])
  useConnectionStore.setState(initialStore, true)
})

describe("PasswordPromptDialog", () => {
  it("stays closed until a password is asked for, then names the connection and focuses the field", async () => {
    renderPrompt()
    expect(screen.queryByRole("dialog")).toBeNull()

    askForPassword()

    expect(await dialog()).toHaveTextContent("Local needs the password of app.")
    await waitFor(() => expect(field()).toHaveFocus())
  })

  it("connects with the typed password, then closes and marks the connection active", async () => {
    vi.mocked(connections.connect).mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderPrompt()
    askForPassword()
    await dialog()

    await user.type(field(), "s3cret{Enter}")

    expect(connections.connect).toHaveBeenCalledWith("uuid-1", {
      password: "s3cret",
      sshSecret: "",
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(useConnectionStore.getState()).toMatchObject({
      activatedKey: "uuid-1",
      passwordKey: null,
    })
  })

  it("says the password is wrong, empties and focuses the field, and lets the user try again", async () => {
    vi.mocked(connections.connect)
      .mockRejectedValueOnce(new AppError("AUTH_FAILED", "28P01"))
      .mockResolvedValueOnce(undefined)
    const user = userEvent.setup()
    renderPrompt()
    askForPassword()
    await dialog()

    await user.type(field(), "nope{Enter}")

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Wrong password. Try again.",
    )
    expect(field()).toHaveValue("")
    expect(field()).toHaveFocus()
    expect(toastError).not.toHaveBeenCalled()
    expect(useConnectionStore.getState().passwordKey).toBe("uuid-1")

    await user.type(field(), "right{Enter}")

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(connections.connect).toHaveBeenLastCalledWith("uuid-1", {
      password: "right",
      sshSecret: "",
    })
  })

  it("shows any other failure in the dialog and stays open", async () => {
    vi.mocked(connections.connect).mockRejectedValue(
      new AppError("CONN_REFUSED", "server is down"),
    )
    const user = userEvent.setup()
    renderPrompt()
    askForPassword()
    await dialog()

    await user.type(field(), "x{Enter}")

    expect(await screen.findByRole("alert")).toHaveTextContent("server is down")
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })

  it("sends one request when submitted twice while it runs", async () => {
    let finish: () => void = () => undefined
    vi.mocked(connections.connect).mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      }),
    )
    const user = userEvent.setup()
    renderPrompt()
    askForPassword()
    await dialog()

    await user.type(field(), "pw{Enter}")
    await user.keyboard("{Enter}")
    await user.click(screen.getByRole("button", { name: "Connect" }))

    expect(connections.connect).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled()

    finish()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("Cancel closes it but keeps waiting for the password of that connection", async () => {
    const user = userEvent.setup()
    renderPrompt()
    askForPassword()
    await dialog()

    await user.click(screen.getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(connections.connect).not.toHaveBeenCalled()
    expect(useConnectionStore.getState()).toMatchObject({
      passwordKey: "uuid-1",
      passwordOpen: false,
    })
  })

  it("starts empty when it opens again", async () => {
    const user = userEvent.setup()
    renderPrompt()
    askForPassword()
    await dialog()
    await user.type(field(), "half")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    act(() => useConnectionStore.getState().setPasswordOpen(true))

    await dialog()
    expect(field()).toHaveValue("")
  })

  it("closes when another connection is selected", async () => {
    renderPrompt()
    askForPassword()
    await dialog()

    act(() => useConnectionStore.getState().select("uuid-2"))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(useConnectionStore.getState().passwordKey).toBeNull()
  })

  it("ignores the answer for a connection the user has left", async () => {
    let finish: () => void = () => undefined
    vi.mocked(connections.connect).mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      }),
    )
    const user = userEvent.setup()
    renderPrompt()
    askForPassword()
    await dialog()
    await user.type(field(), "pw{Enter}")

    act(() => useConnectionStore.getState().select("uuid-2"))
    await act(async () => finish())

    expect(useConnectionStore.getState().activatedKey).toBeNull()
  })

  describe("with an SSH tunnel", () => {
    const ssh = {
      enabled: true,
      host: "bastion",
      port: 22,
      user: "me",
      auth: "password",
      keyPath: "",
    }
    const sshField = () => screen.getByLabelText("SSH password")

    function askForSSH(settings = ssh) {
      const queryClient = createTestQueryClient()
      const tunnelled = makeConnection({
        uuid: "uuid-1",
        name: "Local",
        username: "app",
        ssh: settings,
      })
      vi.mocked(connections.list).mockResolvedValue([tunnelled])
      queryClient.setQueryData(queryKeys.connections, [tunnelled])
      renderWithProviders(<PasswordPromptDialog />, { queryClient })
      act(() => {
        useConnectionStore.getState().select("uuid-1")
        useConnectionStore.getState().requestPassword("uuid-1", "ssh")
      })
    }

    it("asks only for the SSH password when only that is missing", async () => {
      vi.mocked(connections.connect).mockResolvedValue(undefined)
      const user = userEvent.setup()
      askForSSH()

      expect(
        await screen.findByRole("dialog", { name: "Enter the SSH password" }),
      ).toHaveTextContent("Local needs the SSH password of me on bastion.")
      expect(screen.queryByLabelText("Password")).toBeNull()
      await waitFor(() => expect(sshField()).toHaveFocus())
      await user.type(sshField(), "s3cret{Enter}")

      expect(connections.connect).toHaveBeenCalledWith("uuid-1", {
        password: "",
        sshSecret: "s3cret",
      })
    })

    it("asks for the passphrase of a key, and shows why Go refused it", async () => {
      vi.mocked(connections.connect).mockRejectedValue(
        new AppError("SSH_AUTH_FAILED", "The passphrase does not open it."),
      )
      const user = userEvent.setup()
      askForSSH({ ...ssh, auth: "key", keyPath: "~/.ssh/id" })

      expect(
        await screen.findByRole("dialog", { name: "Enter the passphrase" }),
      ).toHaveTextContent("Local needs the passphrase of ~/.ssh/id.")
      await user.type(screen.getByLabelText("Passphrase"), "x{Enter}")

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The passphrase does not open it.",
      )
    })

    it("adds the password when the backend asks for it too, and keeps the other value", async () => {
      vi.mocked(connections.connect)
        .mockRejectedValueOnce(new AppError("AUTH_FAILED", "28P01"))
        .mockRejectedValueOnce(new AppError("SSH_AUTH_FAILED", "refused"))
      const user = userEvent.setup()
      askForSSH()
      await screen.findByRole("dialog")
      await user.type(sshField(), "s3cret{Enter}")

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Wrong password. Try again.",
      )
      expect(field()).toHaveFocus()
      expect(sshField()).toHaveValue("s3cret")

      await user.type(field(), "pw{Enter}")

      expect(connections.connect).toHaveBeenLastCalledWith("uuid-1", {
        password: "pw",
        sshSecret: "s3cret",
      })
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The SSH server refused this password.",
      )
      expect(sshField()).toHaveValue("")
      expect(sshField()).toHaveFocus()
      expect(field()).toHaveValue("pw")
    })
  })
})
