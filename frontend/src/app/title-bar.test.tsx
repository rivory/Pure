import { act, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { appWindow } from "@/api"
import { TitleBar } from "./title-bar"
import { useUiStore } from "./ui-store"

vi.mock("@/api", () => ({
  appWindow: { titleBarDoubleClick: vi.fn() },
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(appWindow.titleBarDoubleClick).mockResolvedValue(undefined)
  useUiStore.setState(useUiStore.getInitialState(), true)
})

describe("TitleBar", () => {
  it("shows the search hint, and the field once the search is visible", () => {
    render(<TitleBar />)
    expect(screen.getByText("Press Cmd+K to search")).toBeInTheDocument()
    expect(screen.queryByPlaceholderText("Search...")).not.toBeInTheDocument()

    act(() => useUiStore.getState().setSearchVisible(true))

    expect(screen.getByPlaceholderText("Search...")).toBeInTheDocument()
  })

  it("hides the field when it loses focus", async () => {
    const user = userEvent.setup()
    useUiStore.getState().setSearchVisible(true)
    render(<TitleBar />)
    expect(screen.getByPlaceholderText("Search...")).toHaveFocus()

    await user.tab()

    expect(useUiStore.getState().searchVisible).toBe(false)
    expect(screen.getByText("Press Cmd+K to search")).toBeInTheDocument()
  })

  it("a double click asks the window to zoom", () => {
    render(<TitleBar />)

    fireEvent.doubleClick(screen.getByText("Press Cmd+K to search"))

    expect(appWindow.titleBarDoubleClick).toHaveBeenCalledTimes(1)
  })

  it("a failing double click is logged, not thrown", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(appWindow.titleBarDoubleClick).mockRejectedValue(new Error("no"))
    render(<TitleBar />)

    fireEvent.doubleClick(screen.getByText("Press Cmd+K to search"))

    await vi.waitFor(() => expect(error).toHaveBeenCalled())
    error.mockRestore()
  })
})
