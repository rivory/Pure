import { beforeEach, describe, expect, it } from "vitest"
import { useUiStore } from "./ui-store"

const { getState, setState } = useUiStore

beforeEach(() => {
  setState(useUiStore.getInitialState(), true)
})

describe("ui store", () => {
  it("starts with the search hidden and the sidebar open", () => {
    expect(getState().searchVisible).toBe(false)
    expect(getState().sidebarOpen).toBe(true)
  })

  it("toggleSearch shows and hides the search", () => {
    getState().toggleSearch()
    expect(getState().searchVisible).toBe(true)

    getState().toggleSearch()
    expect(getState().searchVisible).toBe(false)
  })

  it("setSearchVisible sets it", () => {
    getState().setSearchVisible(true)
    expect(getState().searchVisible).toBe(true)

    getState().setSearchVisible(false)
    expect(getState().searchVisible).toBe(false)
  })

  it("setSidebarOpen sets it", () => {
    getState().setSidebarOpen(false)
    expect(getState().sidebarOpen).toBe(false)
  })
})
