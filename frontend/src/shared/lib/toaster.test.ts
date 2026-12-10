import { describe, expect, it, vi } from "vitest"

import { ignoreToaster, isToasterTarget } from "./toaster"

describe("isToasterTarget", () => {
  it("is true for the toaster and anything inside it", () => {
    const toaster = document.createElement("ol")
    toaster.setAttribute("data-sonner-toaster", "")
    const button = document.createElement("button")
    toaster.appendChild(button)

    expect(isToasterTarget(toaster)).toBe(true)
    expect(isToasterTarget(button)).toBe(true)
  })

  it("is false for other elements and for non-elements", () => {
    expect(isToasterTarget(document.createElement("div"))).toBe(false)
    expect(isToasterTarget(null)).toBe(false)
    expect(isToasterTarget(window)).toBe(false)
  })
})

describe("ignoreToaster", () => {
  it("prevents the default for the toaster and skips the handler", () => {
    const handler = vi.fn()
    const toaster = document.createElement("div")
    toaster.setAttribute("data-sonner-toaster", "")
    const event = {
      target: toaster,
      preventDefault: vi.fn(),
    } as unknown as Event

    ignoreToaster(handler)(event)

    expect(event.preventDefault).toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
  })

  it("passes other events to the handler untouched", () => {
    const handler = vi.fn()
    const event = {
      target: document.createElement("div"),
      preventDefault: vi.fn(),
    } as unknown as Event

    ignoreToaster(handler)(event)

    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(handler).toHaveBeenCalledWith(event)
  })
})
