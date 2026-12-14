import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { SEEN_KEY, showSortNotice, SortNotice } from "./sort-notice"

vi.mock("sonner", () => ({ toast: { custom: vi.fn(), dismiss: vi.fn() } }))

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
})

describe("the sort notice", () => {
  it("comes back after being closed", async () => {
    const onClose = vi.fn()
    render(<SortNotice onClose={onClose} />)

    await userEvent.click(screen.getByRole("button", { name: "Close" }))
    showSortNotice()

    expect(onClose).toHaveBeenCalled()
    expect(toast.custom).toHaveBeenCalledTimes(1)
  })

  it("is gone for good once told not to show again", async () => {
    const onClose = vi.fn()
    render(<SortNotice onClose={onClose} />)

    await userEvent.click(
      screen.getByRole("button", { name: "OK, don't show again" }),
    )
    showSortNotice()

    expect(onClose).toHaveBeenCalled()
    expect(localStorage.getItem(SEEN_KEY)).toBe("1")
    expect(toast.custom).not.toHaveBeenCalled()
  })
})
