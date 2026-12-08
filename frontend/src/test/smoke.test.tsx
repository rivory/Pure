import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

describe("test tooling", () => {
  it("renders an element and uses jest-dom matchers", () => {
    render(<button type="button">Connect</button>)

    expect(screen.getByRole("button", { name: "Connect" })).toBeInTheDocument()
  })
})
