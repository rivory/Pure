import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { connections } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { SidebarProvider } from "@/shared/ui/sidebar"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { ConnectionSwitcher } from "./connection-switcher"
import { useConnectionStore } from "./store"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: {
    list: vi.fn(),
    add: vi.fn(),
    update: vi.fn(),
    setActive: vi.fn(),
  },
}))

const initialStore = useConnectionStore.getState()

beforeEach(() => {
  vi.resetAllMocks()
  useConnectionStore.setState(initialStore, true)
  vi.mocked(connections.list).mockResolvedValue([])
})

describe("ConnectionSwitcher", () => {
  it("keeps its hooks in the same order when the first connection appears", async () => {
    const { queryClient } = renderWithProviders(
      <ConnectionSwitcher onOpen={() => {}} />,
      {
        wrapper: SidebarProvider,
      },
    )
    await waitFor(() =>
      expect(screen.getByText("Add Database")).toBeInTheDocument(),
    )

    // Used to throw "Rendered more hooks than during the previous render".
    act(() => {
      queryClient.setQueryData(queryKeys.connections, [
        makeConnection({ name: "Local" }),
      ])
    })

    await waitFor(() =>
      expect(screen.getAllByText("Local").length).toBeGreaterThan(0),
    )
    expect(screen.queryByText("Add Database")).not.toBeInTheDocument()
  })

  it("shows the selected connection, and follows an edit of it", async () => {
    const first = makeConnection({ uuid: "uuid-1", name: "First" })
    const second = makeConnection({ id: 2, uuid: "uuid-2", name: "Second" })
    useConnectionStore.getState().select("uuid-2")
    vi.mocked(connections.list).mockResolvedValue([first, second])

    const { queryClient } = renderWithProviders(
      <ConnectionSwitcher onOpen={() => {}} />,
      {
        wrapper: SidebarProvider,
      },
    )
    await waitFor(() =>
      expect(screen.getAllByText("Second").length).toBeGreaterThan(0),
    )

    act(() => {
      queryClient.setQueryData(queryKeys.connections, [
        first,
        { ...second, name: "Renamed" },
      ])
    })

    await waitFor(() =>
      expect(screen.getAllByText("Renamed").length).toBeGreaterThan(0),
    )
    expect(screen.queryByText("Second")).not.toBeInTheDocument()
  })

  it("opens the connections, and not a menu of its own", async () => {
    vi.mocked(connections.list).mockResolvedValue([
      makeConnection({ name: "First" }),
    ])
    const onOpen = vi.fn()
    renderWithProviders(<ConnectionSwitcher onOpen={onOpen} />, {
      wrapper: SidebarProvider,
    })

    await userEvent.click(await screen.findByRole("button", { name: /First/ }))

    expect(onOpen).toHaveBeenCalledOnce()
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  })

  it.each([
    [{ production: true, readOnly: true }, "Production"],
    [{ readOnly: true }, "Read only"],
  ])("says when care is needed: %o", async (settings, badge) => {
    vi.mocked(connections.list).mockResolvedValue([makeConnection(settings)])
    renderWithProviders(<ConnectionSwitcher onOpen={() => {}} />, {
      wrapper: SidebarProvider,
    })

    expect(await screen.findByText(badge)).toBeInTheDocument()
  })
})
