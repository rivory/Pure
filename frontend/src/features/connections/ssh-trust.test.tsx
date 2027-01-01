import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppError, connections } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { SidebarProvider } from "@/shared/ui/sidebar"
import { makeConnection } from "@/test/fixtures"
import { createTestQueryClient, renderWithProviders } from "@/test/render"
import { ConnectionSwitcher } from "./connection-switcher"
import { useTrustStore, withTrust } from "./ssh-trust"
import { SSHTrustDialog } from "./ssh-trust-dialog"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: {
    trustSSHHost: vi.fn(),
    list: vi.fn(),
    add: vi.fn(),
    keychainAvailable: vi.fn(),
  },
}))
vi.mock("@/shared/toast", () => ({ toastError: vi.fn() }))

const unknown = (address = "bastion:22") =>
  new AppError("SSH_HOST_UNKNOWN", "First connection", {
    sshHost: { address, keyType: "ssh-ed25519", fingerprint: "SHA256:abc" },
  })
const accept = () => screen.findByRole("button", { name: "Trust and connect" })

beforeEach(() => {
  vi.resetAllMocks()
  useTrustStore.setState(useTrustStore.getInitialState(), true)
  vi.mocked(connections.trustSSHHost).mockResolvedValue(undefined)
})

describe("withTrust", () => {
  it("shows the fingerprint, with the focus on Cancel, and runs the call again once trusted", async () => {
    const run = vi.fn().mockRejectedValueOnce(unknown()).mockResolvedValue("ok")
    const user = userEvent.setup()
    renderWithProviders(<SSHTrustDialog />)
    let result: Promise<string>
    act(() => void (result = withTrust(run)))

    const dialog = await screen.findByRole("dialog", {
      name: "First connection to bastion:22",
    })
    expect(dialog).toHaveTextContent("Check this fingerprint")
    expect(dialog).toHaveTextContent("SHA256:abc")
    expect(dialog).toHaveTextContent("ssh-ed25519")
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus()
    expect(connections.trustSSHHost).not.toHaveBeenCalled()
    await user.click(await accept())

    await expect(result!).resolves.toBe("ok")
    expect(connections.trustSSHHost).toHaveBeenCalledWith(
      "bastion:22",
      "SHA256:abc",
    )
    expect(run).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it.each(["Cancel", "Escape"])("%s trusts nothing", async (how) => {
    const run = vi.fn().mockRejectedValue(unknown())
    const user = userEvent.setup()
    renderWithProviders(<SSHTrustDialog />)
    let failure: Promise<unknown>
    act(() => void (failure = withTrust(run).catch((e: unknown) => e)))
    await screen.findByRole("dialog")

    if (how === "Escape") await user.keyboard("{Escape}")
    else await user.click(screen.getByRole("button", { name: "Cancel" }))

    expect(await failure!).toMatchObject({ code: "CANCELLED" })
    expect(connections.trustSSHHost).not.toHaveBeenCalled()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it("offers nothing for a changed key", async () => {
    renderWithProviders(<SSHTrustDialog />)
    const changed = new AppError(
      "SSH_HOST_CHANGED",
      "not the one in /f, line 3",
    )

    await expect(withTrust(() => Promise.reject(changed))).rejects.toBe(changed)

    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("does not ask for a call nobody waits for, nor repeat it", async () => {
    const run = vi.fn().mockRejectedValue(unknown())
    await expect(withTrust(run, () => false)).rejects.toMatchObject({
      code: "SSH_HOST_UNKNOWN",
    })
    expect(useTrustStore.getState().questions).toEqual([])

    let wanted = true
    const failure = withTrust(run, () => wanted).catch((e: unknown) => e)
    await waitFor(() =>
      expect(useTrustStore.getState().questions).toHaveLength(1),
    )
    wanted = false
    useTrustStore.getState().answer(true)

    expect(await failure).toMatchObject({ code: "CANCELLED" })
    expect(connections.trustSSHHost).not.toHaveBeenCalled()
    expect(run).toHaveBeenCalledTimes(2)
  })

  it("asks once about one key, and in turn about others", async () => {
    const user = userEvent.setup()
    renderWithProviders(<SSHTrustDialog />)
    const call = (address: string) =>
      withTrust(
        vi
          .fn<() => Promise<string>>()
          .mockRejectedValueOnce(unknown(address))
          .mockResolvedValue("ok"),
      )
    let results: Promise<string[]>
    act(
      () =>
        void (results = Promise.all([
          call("a:22"),
          call("a:22"),
          call("b:22"),
        ])),
    )

    await screen.findByRole("dialog", { name: /a:22/ })
    await user.click(await accept())
    await screen.findByRole("dialog", { name: /b:22/ })
    await user.click(await accept())

    await expect(results!).resolves.toEqual(["ok", "ok", "ok"])
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})

// The form is in a dialog, which is in the menu of the sidebar: the question must
// close neither.
it("leaves the form under it open, with what was typed", async () => {
  vi.mocked(connections.keychainAvailable).mockResolvedValue(true)
  vi.mocked(connections.list).mockResolvedValue([makeConnection()])
  vi.mocked(connections.add).mockRejectedValue(unknown())
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(queryKeys.connections, [makeConnection()])
  const user = userEvent.setup()
  renderWithProviders(
    <>
      <SidebarProvider>
        <ConnectionSwitcher />
      </SidebarProvider>
      <SSHTrustDialog />
    </>,
    { queryClient },
  )
  await user.click(screen.getByRole("button", { name: /Local/ }))
  await user.click(await screen.findByText("Add Connection"))
  await user.type(await screen.findByLabelText("Host"), "db.internal")
  await user.type(screen.getByLabelText("Username"), "app")
  await user.click(screen.getByRole("button", { name: "Add" }))

  const question = await screen.findByRole("dialog", { name: /bastion:22/ })
  await user.click(within(question).getByRole("button", { name: "Cancel" }))

  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: /bastion:22/ })).toBeNull(),
  )
  expect(screen.getByLabelText("Host")).toHaveValue("db.internal")
})
