import { beforeEach, describe, expect, it, vi } from "vitest"
import { useCommandRegistry, type Command } from "@/app/commands/registry"
import { useUiStore } from "@/app/ui-store"
import { runMenuCommand } from "./use-app-menu"

const command = (id: string, more: Partial<Command> = {}): Command => ({
  id,
  group: "tabs",
  title: id,
  run: vi.fn(),
  ...more,
})

beforeEach(() => {
  document.body.innerHTML = ""
  useUiStore.setState(useUiStore.getInitialState(), true)
  useUiStore.setState({ view: "app" })
  useCommandRegistry.setState({ commands: {} })
})

describe("runMenuCommand", () => {
  it("runs the command with that id, and nothing when there is none", () => {
    const added = command("tabs.new")
    useCommandRegistry.getState().register([added])

    runMenuCommand("tabs.new")
    runMenuCommand("tabs.unknown")

    expect(added.run).toHaveBeenCalledTimes(1)
  })

  it("does nothing when the command is not possible now", () => {
    const added = command("tabs.reopen", { enabled: () => false })
    useCommandRegistry.getState().register([added])

    runMenuCommand("tabs.reopen")

    expect(added.run).not.toHaveBeenCalled()
  })

  it("runs the command that has the key meanwhile", () => {
    const busy = command("sql.export", {
      shortcut: { key: "e" },
      enabled: () => false,
    })
    const progress = command("sql.progress", { shortcut: { key: "e" } })
    useCommandRegistry.getState().register([busy, progress])

    runMenuCommand("sql.export")

    expect(progress.run).toHaveBeenCalledTimes(1)
  })

  it("does nothing behind a dialog", () => {
    const added = command("tabs.close")
    useCommandRegistry.getState().register([added])
    document.body.innerHTML = '<div role="dialog" data-state="open"></div>'

    runMenuCommand("tabs.close")
    runMenuCommand("palette.search")
    runMenuCommand("view.settings")

    expect(added.run).not.toHaveBeenCalled()
    expect(useUiStore.getState()).toMatchObject({
      paletteOpen: false,
      settingsOpen: false,
    })
  })

  it("opens the palette to search or for commands, but not on Welcome", () => {
    useUiStore.setState({ view: "first-run" })
    runMenuCommand("palette.search")
    expect(useUiStore.getState().paletteOpen).toBe(false)

    useUiStore.setState({ view: "app" })
    runMenuCommand("palette.commands")
    expect(useUiStore.getState()).toMatchObject({
      paletteOpen: true,
      paletteQuery: ">",
    })
  })

  it("opens Settings, on the shortcuts from Help", () => {
    runMenuCommand("help.shortcuts")
    expect(useUiStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsSection: "shortcuts",
    })

    useUiStore.getState().setSettingsOpen(false)
    runMenuCommand("view.settings")
    expect(useUiStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsSection: "general",
    })
  })
})
