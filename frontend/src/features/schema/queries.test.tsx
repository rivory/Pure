import { act, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppError, schema, type model } from "@/api"
import { useConnectionStore } from "@/features/connections/store"
import { SidebarProvider } from "@/shared/ui/sidebar"
import {
  toastError,
  toastFailure,
  toastInfo,
  toastSuccess,
} from "@/shared/toast"
import { renderHookWithProviders, renderWithProviders } from "@/test/render"
import { NavDatabase } from "./database-nav"
import { useDatabases } from "./queries"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  schema: { listDatabases: vi.fn() },
}))
vi.mock("@/shared/toast", () => ({
  toastError: vi.fn(),
  toastFailure: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}))

const initialStore = useConnectionStore.getState()
const db = (name: string, tables: string[] = []): model.Database => ({
  Name: name,
  Tables: tables,
})

// Selects a connection and has the backend confirm it, as App does.
function activate(key: string) {
  act(() => {
    useConnectionStore.getState().select(key)
    useConnectionStore.getState().markActivated(key)
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  useConnectionStore.setState(initialStore, true)
  vi.mocked(toastInfo).mockReturnValue("loading-toast")
  vi.mocked(schema.listDatabases).mockResolvedValue([db("app", ["users"])])
})

describe("useDatabases", () => {
  it("does not call the backend before a connection is activated", async () => {
    // Selected, but the backend has not confirmed it yet.
    act(() => useConnectionStore.getState().select("a"))
    renderHookWithProviders(() => useDatabases())

    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(schema.listDatabases).not.toHaveBeenCalled()
  })

  it("loads once the connection is activated", async () => {
    activate("a")
    const { result } = renderHookWithProviders(() => useDatabases(), {
      reactStrictMode: true,
    })

    await waitFor(() =>
      expect(result.current.data).toEqual([db("app", ["users"])]),
    )
    expect(schema.listDatabases).toHaveBeenCalledTimes(1)
  })

  it("starts when the activation arrives", async () => {
    act(() => useConnectionStore.getState().select("a"))
    const { result } = renderHookWithProviders(() => useDatabases())
    expect(schema.listDatabases).not.toHaveBeenCalled()

    act(() => useConnectionStore.getState().markActivated("a"))

    await waitFor(() => expect(result.current.data).toBeDefined())
    expect(schema.listDatabases).toHaveBeenCalledTimes(1)
  })

  it("reloads for the new connection and keeps the old list meanwhile", async () => {
    activate("a")
    const { result } = renderHookWithProviders(() => useDatabases())
    await waitFor(() =>
      expect(result.current.data).toEqual([db("app", ["users"])]),
    )

    vi.mocked(schema.listDatabases).mockResolvedValue([db("other")])
    act(() => useConnectionStore.getState().select("b"))

    // Not activated yet: no request, and the list of "a" stays.
    expect(schema.listDatabases).toHaveBeenCalledTimes(1)
    expect(result.current.data).toEqual([db("app", ["users"])])

    act(() => useConnectionStore.getState().markActivated("b"))

    await waitFor(() => expect(result.current.data).toEqual([db("other")]))
    expect(schema.listDatabases).toHaveBeenCalledTimes(2)
  })

  it("replaces one loading toast by the result", async () => {
    activate("a")
    renderHookWithProviders(() => useDatabases())

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1))
    expect(toastInfo).toHaveBeenCalledWith(
      "Loading databases",
      "Fetching database information...",
    )
    expect(toastSuccess).toHaveBeenCalledWith(
      "Databases loaded",
      "Successfully loaded 1 databases",
      "loading-toast",
    )
  })

  it("replaces the loading toast by the error, once", async () => {
    vi.mocked(schema.listDatabases).mockRejectedValue(
      new AppError("CONN_REFUSED", "Cannot reach the server"),
    )
    activate("a")
    renderHookWithProviders(() => useDatabases())

    await waitFor(() => expect(toastFailure).toHaveBeenCalledTimes(1))
    expect(toastFailure).toHaveBeenCalledWith(
      "Database loading error",
      "Cannot reach the server",
      "loading-toast",
    )
    // The global handler does not add a second toast.
    expect(toastError).not.toHaveBeenCalled()
  })
})

describe("NavDatabase", () => {
  const wrapper = SidebarProvider

  it("asks for a connection while there is none", () => {
    renderWithProviders(<NavDatabase />, { wrapper })

    expect(screen.getByText(/You need to add/)).toBeInTheDocument()
    expect(schema.listDatabases).not.toHaveBeenCalled()
  })

  it("lists the databases of the active connection", async () => {
    activate("a")
    renderWithProviders(<NavDatabase />, { wrapper })

    expect(await screen.findByText("app")).toBeInTheDocument()
    expect(screen.queryByText(/You need to add/)).not.toBeInTheDocument()
  })

  it("keeps the list on screen while another connection is activated", async () => {
    activate("a")
    renderWithProviders(<NavDatabase />, { wrapper })
    expect(await screen.findByText("app")).toBeInTheDocument()

    act(() => useConnectionStore.getState().select("b"))

    expect(screen.getByText("app")).toBeInTheDocument()
    expect(screen.queryByText(/You need to add/)).not.toBeInTheDocument()
  })
})
