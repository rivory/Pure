import { waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppError, connections } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { makeConnection } from "@/test/fixtures"
import { createTestQueryClient, renderHookWithProviders } from "@/test/render"
import { useUiStore } from "./ui-store"
import { useInitialView } from "./use-initial-view"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn() },
}))
vi.mock("@/shared/toast", () => ({ toastError: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
  useUiStore.setState(useUiStore.getInitialState(), true)
})

describe("useInitialView", () => {
  it("waits for the list before it decides", () => {
    vi.mocked(connections.list).mockReturnValue(new Promise(() => undefined))

    renderHookWithProviders(useInitialView)

    expect(useUiStore.getState().view).toBe("loading")
  })

  it("shows the first run when there is no saved connection", async () => {
    vi.mocked(connections.list).mockResolvedValue([])

    renderHookWithProviders(useInitialView)

    await waitFor(() => expect(useUiStore.getState().view).toBe("first-run"))
  })

  it("treats the null Go sends for an empty list as empty", async () => {
    vi.mocked(connections.list).mockResolvedValue(
      null as unknown as Array<ReturnType<typeof makeConnection>>,
    )

    renderHookWithProviders(useInitialView)

    await waitFor(() => expect(useUiStore.getState().view).toBe("first-run"))
  })

  it("opens the app when there is a saved connection", async () => {
    vi.mocked(connections.list).mockResolvedValue([makeConnection()])

    renderHookWithProviders(useInitialView)

    await waitFor(() => expect(useUiStore.getState().view).toBe("app"))
  })

  it("opens the app when the list cannot be read, not the first run", async () => {
    vi.mocked(connections.list).mockRejectedValue(
      new AppError("INTERNAL", "disk"),
    )

    renderHookWithProviders(useInitialView)

    await waitFor(() => expect(useUiStore.getState().view).toBe("app"))
  })

  it("decides once: a connection added later does not move the view", async () => {
    vi.mocked(connections.list).mockResolvedValue([])
    const queryClient = createTestQueryClient()
    renderHookWithProviders(useInitialView, { queryClient })
    await waitFor(() => expect(useUiStore.getState().view).toBe("first-run"))

    queryClient.setQueryData(queryKeys.connections, [makeConnection()])

    await Promise.resolve()
    expect(useUiStore.getState().view).toBe("first-run")
  })
})
