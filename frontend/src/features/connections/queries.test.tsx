import { act, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { connections } from "@/api"
import { toastError } from "@/shared/toast"
import { queryKeys } from "@/shared/lib/query-keys"
import { makeConnection } from "@/test/fixtures"
import { createTestQueryClient, renderHookWithProviders } from "@/test/render"
import {
  useActivateConnection,
  useActiveConnection,
  useAutoSelectFirst,
  useConnections,
  useUpdateConnection,
} from "./queries"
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
vi.mock("@/shared/toast", () => ({ toastError: vi.fn() }))

const initialStore = useConnectionStore.getState()
const first = makeConnection({ uuid: "uuid-1", name: "First" })
const second = makeConnection({ id: 2, uuid: "uuid-2", name: "Second" })

beforeEach(() => {
  vi.resetAllMocks()
  useConnectionStore.setState(initialStore, true)
  vi.mocked(connections.list).mockResolvedValue([first, second])
  vi.mocked(connections.setActive).mockResolvedValue(undefined)
  vi.mocked(connections.update).mockResolvedValue(undefined)
})

describe("useConnections", () => {
  it("returns the list", async () => {
    const { result } = renderHookWithProviders(() => useConnections())

    await waitFor(() => expect(result.current.data).toEqual([first, second]))
  })

  it("turns the null of an empty list into an empty array", async () => {
    vi.mocked(connections.list).mockResolvedValue(
      null as unknown as Array<ReturnType<typeof makeConnection>>,
    )
    const { result } = renderHookWithProviders(() => useConnections())

    await waitFor(() => expect(result.current.data).toEqual([]))
  })

  it("shows a failure with its title", async () => {
    const error = new Error("unreachable")
    vi.mocked(connections.list).mockRejectedValue(error)
    renderHookWithProviders(() => useConnections())

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        error,
        "Error loading connections",
      ),
    )
  })
})

describe("useAutoSelectFirst and useActiveConnection", () => {
  const useBoth = () => {
    useAutoSelectFirst()
    return useActiveConnection()
  }

  it("selects the first connection when none is selected", async () => {
    const { result } = renderHookWithProviders(useBoth)

    await waitFor(() => expect(result.current).toEqual(first))
    expect(useConnectionStore.getState().activeKey).toBe("uuid-1")
  })

  it("keeps a selection that is still in the list", async () => {
    useConnectionStore.getState().select("uuid-2")
    const { result } = renderHookWithProviders(useBoth)

    await waitFor(() => expect(result.current).toEqual(second))
    expect(useConnectionStore.getState().activeKey).toBe("uuid-2")
  })

  it("selects the first connection when the selected one is gone", async () => {
    useConnectionStore.getState().select("uuid-gone")
    const { result } = renderHookWithProviders(useBoth)

    await waitFor(() => expect(result.current).toEqual(first))
  })

  it("reads the current copy of the connection after an edit", async () => {
    const { result, queryClient } = renderHookWithProviders(useBoth)
    await waitFor(() => expect(result.current?.name).toBe("First"))

    act(() => {
      queryClient.setQueryData(queryKeys.connections, [
        { ...first, name: "Renamed" },
        second,
      ])
    })

    await waitFor(() => expect(result.current?.name).toBe("Renamed"))
  })
})

describe("useActivateConnection", () => {
  const useFlow = () => {
    useAutoSelectFirst()
    return useActivateConnection()
  }

  it("activates the connection once under StrictMode double effects", async () => {
    // The connection is there on the first render, so that the effect that
    // activates it runs twice on mount (StrictMode) and not once data arrives.
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(queryKeys.connections, [first, second])
    useConnectionStore.getState().select("uuid-1")
    const { result } = renderHookWithProviders(useFlow, {
      queryClient,
      reactStrictMode: true,
    })

    await waitFor(() => expect(result.current.connected).toBe(true))
    expect(connections.setActive).toHaveBeenCalledTimes(1)
    expect(connections.setActive).toHaveBeenCalledWith(first)
  })

  it("activates again when another connection is selected", async () => {
    const { result } = renderHookWithProviders(useFlow, {
      reactStrictMode: true,
    })
    await waitFor(() => expect(result.current.connected).toBe(true))

    act(() => useConnectionStore.getState().select("uuid-2"))

    // Not connected until the backend confirms the new connection.
    expect(result.current.connected).toBe(false)
    await waitFor(() => expect(result.current.connected).toBe(true))
    expect(connections.setActive).toHaveBeenCalledTimes(2)
    expect(connections.setActive).toHaveBeenLastCalledWith(second)
  })

  it("is not connected and shows a toast when the activation fails", async () => {
    const error = new Error("refused")
    vi.mocked(connections.setActive).mockRejectedValue(error)
    const { result } = renderHookWithProviders(useFlow)

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        error,
        "Error setting active connections",
      ),
    )
    expect(result.current.connected).toBe(false)
  })

  it("does not activate before there is a connection", async () => {
    vi.mocked(connections.list).mockResolvedValue([])
    const { result } = renderHookWithProviders(useFlow)

    await waitFor(() => expect(connections.list).toHaveBeenCalledTimes(1))
    expect(result.current.connected).toBe(false)
    expect(connections.setActive).not.toHaveBeenCalled()
  })
})

describe("useUpdateConnection", () => {
  it("saves with the password and activates the connection again when it is the active one", async () => {
    useConnectionStore.getState().select("uuid-1")
    const { result, queryClient } = renderHookWithProviders(() =>
      useUpdateConnection(),
    )
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    const edited = { ...first, name: "Edited" }

    await act(() =>
      result.current.mutateAsync({ connection: edited, password: "secret" }),
    )

    expect(connections.update).toHaveBeenCalledWith(edited, "secret")
    expect(connections.setActive).toHaveBeenCalledWith(edited)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["connections"] })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["schema", "uuid-1"],
    })
  })

  it("does not activate a connection that is not the active one", async () => {
    useConnectionStore.getState().select("uuid-1")
    const { result } = renderHookWithProviders(() => useUpdateConnection())

    await act(() =>
      result.current.mutateAsync({ connection: second, password: "" }),
    )

    expect(connections.update).toHaveBeenCalledWith(second, "")
    expect(connections.setActive).not.toHaveBeenCalled()
  })
})
