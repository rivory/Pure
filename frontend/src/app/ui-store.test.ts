import { beforeEach, describe, expect, it, vi } from "vitest"
import { useUiStore } from "./ui-store"

const { getState, setState } = useUiStore

beforeEach(() => {
  setState(useUiStore.getInitialState(), true)
})

describe("ui store", () => {
  it("starts in the SQL mode with the palette and the dialogs closed and the sidebar open", () => {
    expect(getState().mode).toBe("sql")
    expect(getState().paletteOpen).toBe(false)
    expect(getState().connectionsDialog).toBeNull()
    expect(getState().sidebarOpen).toBe(true)
  })

  it("togglePalette opens and closes the palette", () => {
    getState().togglePalette()
    expect(getState().paletteOpen).toBe(true)

    getState().togglePalette()
    expect(getState().paletteOpen).toBe(false)
  })

  it("setPaletteOpen sets it", () => {
    getState().setPaletteOpen(true)
    expect(getState().paletteOpen).toBe(true)

    getState().setPaletteOpen(false)
    expect(getState().paletteOpen).toBe(false)
  })

  it("setConnectionsDialog picks the list, the form or none", () => {
    getState().setConnectionsDialog("list")
    expect(getState().connectionsDialog).toBe("list")

    getState().setConnectionsDialog("add")
    expect(getState().connectionsDialog).toBe("add")

    getState().setConnectionsDialog(null)
    expect(getState().connectionsDialog).toBeNull()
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
