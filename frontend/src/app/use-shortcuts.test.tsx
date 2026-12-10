import { fireEvent, render } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import { useTabsStore } from "@/features/sql/tabs-store"
import { useShortcuts } from "./use-shortcuts"
import { useUiStore } from "./ui-store"

function Harness() {
  useShortcuts()
  return null
}

// True when a listener called preventDefault (fireEvent then returns false).
function press(init: KeyboardEventInit) {
  return !fireEvent.keyDown(window, init)
}

beforeEach(() => {
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useUiStore.setState(useUiStore.getInitialState(), true)
})

describe("useShortcuts", () => {
  it("Cmd+T adds a tab and keeps the browser from handling the key", () => {
    render(<Harness />)

    const prevented = press({ key: "t", metaKey: true, cancelable: true })

    expect(prevented).toBe(true)
    expect(useTabsStore.getState().tabs.map((t) => t.title)).toEqual([
      "Query 1",
      "Query 2",
    ])
    expect(useTabsStore.getState().activeTabId).toBe("2")
  })

  it("Ctrl+T adds a tab too", () => {
    render(<Harness />)

    press({ key: "t", ctrlKey: true })

    expect(useTabsStore.getState().tabs).toHaveLength(2)
  })

  it("Cmd+K and Ctrl+K toggle the search field", () => {
    render(<Harness />)

    press({ key: "k", metaKey: true })
    expect(useUiStore.getState().searchVisible).toBe(true)

    press({ key: "k", ctrlKey: true })
    expect(useUiStore.getState().searchVisible).toBe(false)
  })

  it("ignores the keys without Cmd or Ctrl, and other keys with them", () => {
    render(<Harness />)

    press({ key: "t" })
    press({ key: "k" })
    press({ key: "x", metaKey: true })

    expect(useTabsStore.getState().tabs).toHaveLength(1)
    expect(useUiStore.getState().searchVisible).toBe(false)
  })

  it("stops listening when it unmounts", () => {
    const { unmount } = render(<Harness />)
    unmount()

    press({ key: "t", metaKey: true })

    expect(useTabsStore.getState().tabs).toHaveLength(1)
  })
})
