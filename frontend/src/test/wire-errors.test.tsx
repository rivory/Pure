// A rejected call carries the JSON of the Go error as
// its message. These tests send that JSON, for each of the 7 codes, through the
// real api wrapper (call) and check that what the user reads in the toast is
// the decoded message, never the JSON. Only sonner and the Wails bindings
// (the api functions) are replaced.
import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { call, connections, schema } from "@/api"
import { APP_ERROR_CODES } from "@/api/errors"
import { ConnectionAddDialog } from "@/features/connections/connection-add-dialog"
import { useConnectionStore } from "@/features/connections/store"
import { SchemaTree } from "@/features/schema/schema-tree"
import { toastError } from "@/shared/toast"
import { renderWithProviders } from "@/test/render"

vi.mock("sonner")
vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: {
    list: vi.fn(),
    add: vi.fn(),
    update: vi.fn(),
    keychainAvailable: vi.fn(),
  },
  schema: { getSnapshot: vi.fn(), listDatabaseNames: vi.fn() },
}))

const message = (code: string) => `message of ${code}`
const wire = (code: string) =>
  JSON.stringify({ code, message: message(code), retryable: false })

// What Wails does: the call rejects with an Error whose message is the string
// the Go ErrorFormatter returned.
const reject = (code: string) => () =>
  call(() => Promise.reject(new Error(wire(code))))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connections.list).mockResolvedValue([])
  useConnectionStore.setState(useConnectionStore.getInitialState(), true)
})

describe.each(APP_ERROR_CODES)("an error with code %s", (code) => {
  it("shows its decoded message in toastError", () => {
    toastError(new Error(wire(code)))
    toastError(wire(code), "Titled")

    expect(toast.error).toHaveBeenNthCalledWith(1, "Something went wrong", {
      description: message(code),
    })
    expect(toast.error).toHaveBeenNthCalledWith(2, "Titled", {
      description: message(code),
    })
  })

  it("shows its decoded message when the connection add dialog fails", async () => {
    vi.mocked(connections.add).mockImplementation(reject(code))
    const user = userEvent.setup()
    renderWithProviders(
      <ConnectionAddDialog dialogTrigger={<button>New</button>} />,
    )
    await user.click(screen.getByRole("button", { name: "New" }))
    await user.type(screen.getByLabelText("Host"), "db.example.com")
    await user.type(screen.getByLabelText("Username"), "app")
    await user.click(screen.getByRole("button", { name: "Add" }))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Uh oh! Something went wrong.", {
        description: message(code),
      }),
    )
    expect(JSON.stringify(vi.mocked(toast.error).mock.calls)).not.toContain(
      '{\\"code\\"',
    )
  })

  it("shows its decoded message, with the code, in the tree when the snapshot fails", async () => {
    vi.mocked(schema.getSnapshot).mockImplementation(reject(code))
    act(() => {
      useConnectionStore.getState().select("a")
      useConnectionStore.getState().markActivated("a")
    })
    renderWithProviders(<SchemaTree database="" />)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(message(code))
    expect(alert).toHaveTextContent(code)
    expect(JSON.stringify(alert.textContent)).not.toContain('{\\"code\\"')
    expect(toast.error).not.toHaveBeenCalled()
  })
})
