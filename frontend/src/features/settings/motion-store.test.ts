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

    // The system setting gets Calm: fades, no movement.
    expect(page()).toBe("calm")
    expect(useMotionStore.getState().level).toBe("calm")
  })

  it("lets Full, Calm and Off override the system, and saves the choice", async () => {
    system.reduced = true
    const { useMotionStore } = await load()
    expect(page()).toBe("calm")

    useMotionStore.getState().setMotion("full")
    expect(page()).toBe("full")
    expect(localStorage.getItem("motion")).toBe("full")

    system.reduced = false
    useMotionStore.getState().setMotion("off")
    expect(page()).toBe("off")
    expect(useMotionStore.getState().level).toBe("off")

    useMotionStore.getState().setMotion("calm")
    expect(page()).toBe("calm")
    expect(localStorage.getItem("motion")).toBe("calm")
  })

  it("keeps an explicit choice when the system setting changes", async () => {
    const { useMotionStore } = await load()
    useMotionStore.getState().setMotion("full")

    system.reduced = true
    listeners.forEach((listener) => listener())

    expect(page()).toBe("full")
  })

  it("reads the saved choice, ignores an unknown one, and turns the old Reduced into Calm", async () => {
    localStorage.setItem("motion", "off")
    expect((await load()).readStoredMotion()).toBe("off")

    localStorage.setItem("motion", "reduced")
    expect((await load()).readStoredMotion()).toBe("calm")

    localStorage.setItem("motion", "sometimes")
    expect((await load()).readStoredMotion()).toBe("system")
  })
})
