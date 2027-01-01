import { fireEvent, render } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useCommandRegistry } from "@/app/commands/registry"
import { useAppCommands } from "@/app/commands/app-commands"
import { useTabsStore } from "@/features/sql/tabs-store"
import { useShortcuts } from "./use-shortcuts"
import { useUiStore } from "./ui-store"

function Harness() {
  useAppCommands()
  useShortcuts()
  return null
}

// True when a listener called preventDefault (fireEvent then returns false).
function press(init: KeyboardEventInit, target: Window | Element = window) {
  return !fireEvent.keyDown(target, { cancelable: true, ...init })
}

beforeEach(() => {
  useCommandRegistry.setState({ commands: {} })
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useUiStore.setState(useUiStore.getInitialState(), true)
  // These tests drive the app, not the Welcome screen.
  useUiStore.setState({ view: "app" })
})

describe("useShortcuts", () => {
  it("Cmd+N adds a tab through the registry and keeps the browser from handling the key", () => {
    render(<Harness />)

    const prevented = press({ key: "n", metaKey: true })

    expect(prevented).toBe(true)
    expect(useTabsStore.getState().tabs.map((t) => t.title)).toEqual([
      "Query 1",
      "Query 2",
    ])
    expect(useTabsStore.getState().activeTabId).toBe("2")
  })

  it("Ctrl+T adds a tab too", () => {
    render(<Harness />)

    press({ key: "n", ctrlKey: true })

    expect(useTabsStore.getState().tabs).toHaveLength(2)
  })

  it("runs whatever command is registered for a key, not only tabs", () => {
    const run = vi.fn()
    useCommandRegistry
      .getState()
      .register([
        { id: "x", group: "view", title: "X", shortcut: { key: "y" }, run },
      ])
    render(<Harness />)

    press({ key: "y", metaKey: true })

    expect(run).toHaveBeenCalledTimes(1)
  })

  it("does not run a shortcut whose command is not enabled", () => {
    const run = vi.fn()
    useCommandRegistry.getState().register([
      {
        id: "x",
        group: "view",
        title: "X",
        shortcut: { key: "y" },
        enabled: () => false,
        run,
      },
    ])
    render(<Harness />)

    press({ key: "y", metaKey: true })

    expect(run).not.toHaveBeenCalled()
  })

  it("Cmd+P and Ctrl+K toggle the palette", () => {
    render(<Harness />)

    expect(press({ key: "p", metaKey: true })).toBe(true)
    expect(useUiStore.getState().paletteOpen).toBe(true)

    press({ key: "p", ctrlKey: true })
    expect(useUiStore.getState().paletteOpen).toBe(false)
  })

  it("ignores the keys without Cmd or Ctrl, and other keys with them", () => {
    render(<Harness />)

    press({ key: "n" })
    press({ key: "p" })
    press({ key: "x", metaKey: true })
    press({ key: "t", metaKey: true, shiftKey: true })

    expect(useTabsStore.getState().tabs).toHaveLength(1)
    expect(useUiStore.getState().paletteOpen).toBe(false)
  })

  it("ignores a held key", () => {
    render(<Harness />)

    press({ key: "n", metaKey: true, repeat: true })
    press({ key: "p", metaKey: true, repeat: true })

    expect(useTabsStore.getState().tabs).toHaveLength(1)
    expect(useUiStore.getState().paletteOpen).toBe(false)
  })

  // Or the menu bar of macOS would get it, and run the command.
  it("takes a held key that is a shortcut, and leaves the others", () => {
    render(<Harness />)

    expect(press({ key: "n", metaKey: true, repeat: true })).toBe(true)
    expect(press({ key: "p", metaKey: true, repeat: true })).toBe(true)
    expect(press({ key: "v", metaKey: true, repeat: true })).toBe(false)
  })

  it("leaves a key alone that the target already handled", () => {
    render(<Harness />)
    const input = document.createElement("input")
    document.body.append(input)
    input.addEventListener("keydown", (e) => e.preventDefault())

    press({ key: "n", ctrlKey: true, bubbles: true }, input)
    press({ key: "p", ctrlKey: true, bubbles: true }, input)

    expect(useTabsStore.getState().tabs).toHaveLength(1)
    expect(useUiStore.getState().paletteOpen).toBe(false)
    input.remove()
  })

  describe("while a dialog is open", () => {
    function openDialog(attributes: Record<string, string> = {}) {
      const dialog = document.createElement("div")
      dialog.setAttribute("role", "dialog")
      dialog.setAttribute("data-state", "open")
      for (const [name, value] of Object.entries(attributes)) {
        dialog.setAttribute(name, value)
      }
      document.body.append(dialog)
      return dialog
    }

    it("Cmd+N and Cmd+P do nothing behind another dialog", () => {
      render(<Harness />)
      const dialog = openDialog()

      const prevented = press({ key: "n", metaKey: true })
      press({ key: "p", metaKey: true })

      expect(prevented).toBe(false)
      expect(useTabsStore.getState().tabs).toHaveLength(1)
      expect(useUiStore.getState().paletteOpen).toBe(false)
      dialog.remove()
    })

    it("a closed dialog does not block", () => {
      render(<Harness />)
      const dialog = openDialog({ "data-state": "closed" })

      press({ key: "n", metaKey: true })

      expect(useTabsStore.getState().tabs).toHaveLength(2)
      dialog.remove()
    })

    it("the palette itself still closes with Cmd+P, but runs no other shortcut", () => {
      render(<Harness />)
      useUiStore.getState().setPaletteOpen(true)
      const palette = openDialog({ "data-command-palette": "" })

      press({ key: "n", metaKey: true })
      expect(useTabsStore.getState().tabs).toHaveLength(1)

      press({ key: "p", metaKey: true })
      expect(useUiStore.getState().paletteOpen).toBe(false)
      palette.remove()
    })
  })

  it("stops listening when it unmounts", () => {
    const { unmount } = render(<Harness />)
    unmount()

    press({ key: "n", metaKey: true })
    press({ key: "p", metaKey: true })

    expect(useTabsStore.getState().tabs).toHaveLength(1)
    expect(useUiStore.getState().paletteOpen).toBe(false)
  })
})
