import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ModeSwitch } from "./mode-switch"
import { useUiStore } from "./ui-store"

vi.mock("@/shared/lib/features", () => ({ AI_ENABLED: true }))

beforeEach(() => {
  useUiStore.setState(useUiStore.getInitialState(), true)
})

describe("ModeSwitch with Ask AI on", () => {
  it("Ask AI is a normal enabled segment with no note", async () => {
    const user = userEvent.setup()
    render(<ModeSwitch />)
    const askAi = screen.getByRole("button", { name: "Ask AI" })

    expect(askAi).not.toHaveAttribute("aria-disabled")

    await user.hover(askAi)
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument()
  })

  it("the segments switch the mode and show which one is pressed", async () => {
    const user = userEvent.setup()
    render(<ModeSwitch />)

    await user.click(screen.getByRole("button", { name: "Ask AI" }))
    expect(useUiStore.getState().mode).toBe("ask-ai")
    expect(screen.getByRole("button", { name: "Ask AI" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(screen.getByRole("button", { name: "SQL" })).toHaveAttribute(
      "aria-pressed",
      "false",
    )

    await user.click(screen.getByRole("button", { name: "SQL" }))
    expect(useUiStore.getState().mode).toBe("sql")
  })
})
