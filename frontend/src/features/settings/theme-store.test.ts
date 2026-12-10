import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The store reads localStorage and puts the class on the page when its module
// loads, so every test sets the saved value first and loads the module afresh.
async function loadStore(saved?: string) {
  vi.resetModules()
  if (saved !== undefined) localStorage.setItem("theme", saved)
  return import("./theme-store")
}

const classes = () => [...document.documentElement.classList]

beforeEach(() => {
  localStorage.clear()
  document.documentElement.className = ""
})

afterEach(() => {
  localStorage.clear()
  document.documentElement.className = ""
})

describe("theme store", () => {
  it("honours a saved light theme", async () => {
    const { useThemeStore } = await loadStore("light")

    expect(useThemeStore.getState().theme).toBe("light")
    expect(classes()).toEqual(["light"])
    expect(localStorage.getItem("theme")).toBe("light")
  })

  it("is dark when nothing is saved", async () => {
    const { useThemeStore } = await loadStore()

    expect(useThemeStore.getState().theme).toBe("dark")
    expect(classes()).toEqual(["dark"])
    expect(localStorage.getItem("theme")).toBe("dark")
  })

  it("falls back to dark for an unknown saved value", async () => {
    const { useThemeStore } = await loadStore("solarized")

    expect(useThemeStore.getState().theme).toBe("dark")
    expect(classes()).toEqual(["dark"])
    expect(localStorage.getItem("theme")).toBe("dark")
  })

  it("toggling swaps the class and saves the plain string", async () => {
    const { useThemeStore } = await loadStore("dark")

    useThemeStore.getState().toggle()
    expect(useThemeStore.getState().theme).toBe("light")
    expect(classes()).toEqual(["light"])
    expect(localStorage.getItem("theme")).toBe("light")

    useThemeStore.getState().toggle()
    expect(classes()).toEqual(["dark"])
    expect(localStorage.getItem("theme")).toBe("dark")
  })

  it("setTheme applies the theme it is given", async () => {
    const { useThemeStore } = await loadStore("dark")

    useThemeStore.getState().setTheme("light")

    expect(classes()).toEqual(["light"])
    expect(localStorage.getItem("theme")).toBe("light")
  })

  it("useTheme has the shape of the old context and a toggle", async () => {
    const { useTheme } = await loadStore("light")
    const { renderHook, act } = await import("@testing-library/react")

    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe("light")

    act(() => result.current.toggle())
    expect(result.current.theme).toBe("dark")

    act(() => result.current.setTheme("light"))
    expect(result.current.theme).toBe("light")
  })
})
