import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it } from "vitest"
import { ModeSwitch } from "./mode-switch"
import { useUiStore } from "./ui-store"

const NOTE = "Ask AI comes in a later version"

beforeEach(() => {
  useUiStore.setState(useUiStore.getInitialState(), true)
})

describe("ModeSwitch with Ask AI off", () => {
  it("shows SQL as the pressed segment", () => {
    render(<ModeSwitch />)

    expect(screen.getByRole("group", { name: "Mode" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "SQL" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(screen.getByRole("button", { name: "Ask AI" })).toHaveAttribute(
      "aria-pressed",
      "false",
    )
  })

  it("Ask AI is aria-disabled, not disabled, so it stays focusable", () => {
    render(<ModeSwitch />)

    const askAi = screen.getByRole("button", { name: "Ask AI" })

    expect(askAi).toHaveAttribute("aria-disabled", "true")
    expect(askAi).not.toBeDisabled()
  })

  it("Tab reaches Ask AI after SQL and the note shows on keyboard focus", async () => {
    const user = userEvent.setup()
    render(<ModeSwitch />)

    await user.tab()
    expect(screen.getByRole("button", { name: "SQL" })).toHaveFocus()
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument()

    await user.tab()
    const askAi = screen.getByRole("button", { name: "Ask AI" })
    expect(askAi).toHaveFocus()
    expect(await screen.findByRole("tooltip")).toHaveTextContent(NOTE)
    expect(askAi).toHaveAccessibleDescription(NOTE)
  })

  it("Escape dismisses the note", async () => {
    const user = userEvent.setup()
    render(<ModeSwitch />)
    await user.tab()
    await user.tab()
    expect(await screen.findByRole("tooltip")).toBeInTheDocument()

    await user.keyboard("{Escape}")

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument()
  })

  it("shows the note on hover and hides it when the pointer leaves", async () => {
    const user = userEvent.setup()
    render(<ModeSwitch />)
    const askAi = screen.getByRole("button", { name: "Ask AI" })

    await user.hover(askAi)
    expect(await screen.findByRole("tooltip")).toHaveTextContent(NOTE)

    await user.unhover(askAi)
    await waitFor(() =>
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument(),
    )
  })

  it("a click on Ask AI does nothing: the mode stays SQL", async () => {
    const user = userEvent.setup()
    render(<ModeSwitch />)

    await user.click(screen.getByRole("button", { name: "Ask AI" }))

    expect(useUiStore.getState().mode).toBe("sql")
    expect(screen.getByRole("button", { name: "SQL" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
  })

  it("Enter and Space on Ask AI do nothing either", async () => {
    const user = userEvent.setup()
    render(<ModeSwitch />)
    await user.tab()
    await user.tab()

    await user.keyboard("{Enter}")
    await user.keyboard(" ")

    expect(useUiStore.getState().mode).toBe("sql")
  })
})
