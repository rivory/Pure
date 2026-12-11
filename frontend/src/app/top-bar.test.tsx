import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { appWindow } from "@/api"
import { useThemeStore } from "@/features/settings/theme-store"
import { TopBar } from "./top-bar"
import { useUiStore } from "./ui-store"

vi.mock("@/api", () => ({
  appWindow: { titleBarDoubleClick: vi.fn() },
}))

const searchButton = () =>
  screen.getByRole("button", { name: /Search tables, queries and actions/ })

// The value of --wails-draggable an element gets: its own, or the nearest
// ancestor's, as the browser inherits a custom property.
function draggable(el: Element): string | undefined {
  for (let node: Element | null = el; node; node = node.parentElement) {
    const value = (node as HTMLElement).style.getPropertyValue(
      "--wails-draggable",
    )
    if (value) return value
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(appWindow.titleBarDoubleClick).mockResolvedValue(undefined)
  useUiStore.setState(useUiStore.getInitialState(), true)
  useThemeStore.getState().setTheme("dark")
})

describe("TopBar", () => {
  it("is the banner and is 44 px high on the side surface", () => {
    render(<TopBar />)

    const bar = screen.getByRole("banner")
    expect(bar).toHaveClass("h-11", "bg-ps-side")
    expect(draggable(bar)).toBe("drag")
  })

  it("shows the mode switch, the search button with its keycap and the theme toggle", () => {
    render(<TopBar />)

    expect(screen.getByRole("button", { name: "SQL" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Ask AI" })).toBeInTheDocument()
    expect(searchButton()).toHaveTextContent(/⌘K|Ctrl K/)
    expect(
      screen.getByRole("button", { name: "Switch to the light theme" }),
    ).toBeInTheDocument()
  })

  it("a click on the search button opens the palette, not an inline field", async () => {
    const user = userEvent.setup()
    render(<TopBar />)

    await user.click(searchButton())

    expect(useUiStore.getState().paletteOpen).toBe(true)
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    expect(searchButton()).toHaveAttribute("aria-haspopup", "dialog")
  })

  it("the theme toggle in the bar switches the page class", async () => {
    const user = userEvent.setup()
    render(<TopBar />)

    await user.click(
      screen.getByRole("button", { name: "Switch to the light theme" }),
    )

    expect(document.documentElement).toHaveClass("light")
    expect(document.documentElement).not.toHaveClass("dark")
  })

  it("a double click on the bar asks the window to zoom", () => {
    render(<TopBar />)

    fireEvent.doubleClick(screen.getByRole("banner"))

    expect(appWindow.titleBarDoubleClick).toHaveBeenCalledTimes(1)
  })

  it("a failing double click is logged, not thrown", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(appWindow.titleBarDoubleClick).mockRejectedValue(new Error("no"))
    render(<TopBar />)

    fireEvent.doubleClick(screen.getByRole("banner"))

    await vi.waitFor(() => expect(error).toHaveBeenCalled())
    error.mockRestore()
  })

  it("every control opts out of the drag and swallows the double click", () => {
    render(<TopBar />)
    const controls = [
      screen.getByRole("button", { name: "SQL" }),
      screen.getByRole("button", { name: "Ask AI" }),
      searchButton(),
      screen.getByRole("button", { name: "Switch to the light theme" }),
    ]

    for (const control of controls) {
      expect(draggable(control)).toBe("no-drag")
      fireEvent.doubleClick(control)
    }

    expect(appWindow.titleBarDoubleClick).not.toHaveBeenCalled()
  })
})
