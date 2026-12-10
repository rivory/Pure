import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ErrorBoundary } from "./error-boundary"

// The cause of the failure: a test fixes it before it clicks "Try again".
let broken = true

function Child() {
  if (broken) throw new Error("render exploded")
  return <p>All good</p>
}

beforeEach(() => {
  broken = true
  // React and the boundary log the expected error: keep the output quiet.
  vi.spyOn(console, "error").mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("ErrorBoundary", () => {
  it("renders its children when nothing throws", () => {
    broken = false
    render(
      <ErrorBoundary>
        <Child />
      </ErrorBoundary>,
    )

    expect(screen.getByText("All good")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("renders a readable fallback when a child throws, and logs the error", () => {
    render(
      <ErrorBoundary>
        <Child />
      </ErrorBoundary>,
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("Something went wrong")
    expect(alert).toHaveTextContent("render exploded")
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible()
    expect(screen.queryByText("All good")).not.toBeInTheDocument()
    expect(console.error).toHaveBeenCalledWith(
      "Render error",
      expect.objectContaining({ message: "render exploded" }),
      expect.any(String),
    )
  })

  it("Try again renders the children again once the cause is fixed", async () => {
    const user = userEvent.setup()
    render(
      <ErrorBoundary>
        <Child />
      </ErrorBoundary>,
    )

    broken = false
    await user.click(screen.getByRole("button", { name: "Try again" }))

    expect(screen.getByText("All good")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("shows the fallback again when the children still throw", async () => {
    const user = userEvent.setup()
    render(
      <ErrorBoundary>
        <Child />
      </ErrorBoundary>,
    )

    await user.click(screen.getByRole("button", { name: "Try again" }))

    expect(screen.getByRole("alert")).toHaveTextContent("render exploded")
  })
})
