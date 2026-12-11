import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"
import { useThemeStore } from "./theme-store"
import { ThemeToggle } from "./theme-toggle"

afterEach(() => {
  useThemeStore.getState().setTheme("dark")
})

describe("ThemeToggle", () => {
  it("switches the theme and the page class on click", async () => {
    const user = userEvent.setup()
    useThemeStore.getState().setTheme("dark")
    render(<ThemeToggle />)

    await user.click(
      screen.getByRole("button", { name: "Switch to the light theme" }),
    )

    expect(useThemeStore.getState().theme).toBe("light")
    expect(document.documentElement).toHaveClass("light")
    expect(document.documentElement).not.toHaveClass("dark")
    expect(
      screen.getByRole("button", { name: "Switch to the dark theme" }),
    ).toBeInTheDocument()
  })
})
