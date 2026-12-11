import { beforeEach, describe, expect, it, vi } from "vitest"
import { useUiStore } from "./ui-store"

const { getState, setState } = useUiStore

beforeEach(() => {
  setState(useUiStore.getInitialState(), true)
})

describe("ui store", () => {
  it("starts in the SQL mode with the search hidden and the sidebar open", () => {
    expect(getState().mode).toBe("sql")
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

  it("setMode cannot enter Ask AI while it is off", () => {
    getState().setMode("ask-ai")
    expect(getState().mode).toBe("sql")
  })
})

describe("ui store with Ask AI on", () => {
  it("setMode switches between the modes", async () => {
    vi.resetModules()
    vi.doMock("@/shared/lib/features", () => ({ AI_ENABLED: true }))
    const { useUiStore: store } = await import("./ui-store")

    store.getState().setMode("ask-ai")
    expect(store.getState().mode).toBe("ask-ai")

    store.getState().setMode("sql")
    expect(store.getState().mode).toBe("sql")

    vi.doUnmock("@/shared/lib/features")
    vi.resetModules()
  })
})
