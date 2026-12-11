import { beforeEach, describe, expect, it, vi } from "vitest"

// The store reads the saved value and the system setting when it loads, so each
// test loads it afresh.
const listeners: Array<() => void> = []
const system = { reduced: false }

async function load() {
  vi.resetModules()
  return await import("./motion-store")
}

const page = () => document.documentElement.dataset.motion

beforeEach(() => {
  localStorage.clear()
  listeners.length = 0
  system.reduced = false
  vi.spyOn(window, "matchMedia").mockImplementation(
    () =>
      ({
        get matches() {
          return system.reduced
        },
        addEventListener: (_: string, listener: () => void) =>
          listeners.push(listener),
      }) as unknown as MediaQueryList,
  )
})

describe("motion store", () => {
  it("follows the system by default, and its changes", async () => {
    const { useMotionStore } = await load()
    expect(useMotionStore.getState().motion).toBe("system")
    expect(page()).toBe("full")

    system.reduced = true
    listeners.forEach((listener) => listener())

    expect(page()).toBe("reduced")
  })

  it("lets On and Reduced override the system, and saves the choice", async () => {
    system.reduced = true
    const { useMotionStore } = await load()
    expect(page()).toBe("reduced")

    useMotionStore.getState().setMotion("full")
    expect(page()).toBe("full")
    expect(localStorage.getItem("motion")).toBe("full")

    system.reduced = false
    useMotionStore.getState().setMotion("reduced")
    expect(page()).toBe("reduced")
  })

  it("reads the saved choice, and ignores an unknown one", async () => {
    localStorage.setItem("motion", "reduced")
    expect((await load()).readStoredMotion()).toBe("reduced")

    localStorage.setItem("motion", "sometimes")
    expect((await load()).readStoredMotion()).toBe("system")
  })
})
