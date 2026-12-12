import { render, screen } from "@testing-library/react"
import { expect, it } from "vitest"
import { Input } from "./input"

it("asks the system not to capitalise or correct what is typed", () => {
  render(<Input aria-label="Host" />)
  const input = screen.getByLabelText("Host")
  expect(input).toHaveAttribute("autocapitalize", "off")
  expect(input).toHaveAttribute("autocorrect", "off")
  expect(input).toHaveAttribute("spellcheck", "false")
})

it("lets a caller turn them back on", () => {
  render(<Input aria-label="Note" autoCapitalize="sentences" />)
  expect(screen.getByLabelText("Note")).toHaveAttribute(
    "autocapitalize",
    "sentences",
  )
})
