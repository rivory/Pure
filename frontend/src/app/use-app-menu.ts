import { useEffect } from "react"
import { subscribe } from "@/api"
import { findById, useCommandRegistry } from "@/app/commands/registry"
import { COMMAND_PREFIX } from "@/app/commands/shortcut"
import { useUiStore } from "@/app/ui-store"
import { ANY_DIALOG_OPEN, OTHER_DIALOG_OPEN } from "@/app/use-shortcuts"

// Runs what was picked in the menu bar of macOS (app/menu.go sends the id of a
// command). The same rules as for the keys: nothing happens behind a dialog, and
// a command that is not possible now does nothing.
export function runMenuCommand(id: string) {
  const ui = useUiStore.getState()
  if (id === "palette.search" || id === "palette.commands") {
    if (ui.view !== "app" || document.querySelector(OTHER_DIALOG_OPEN)) return
    ui.togglePalette(id === "palette.commands" ? COMMAND_PREFIX : "")
    return
  }
  if (document.querySelector(ANY_DIALOG_OPEN)) return
  // Welcome has Settings too, and no commands.
  if (id === "view.settings") ui.setSettingsOpen(true)
  else if (id === "help.shortcuts") ui.setSettingsOpen(true, "shortcuts")
  else findById(useCommandRegistry.getState().commands, id)?.run()
}

export function useAppMenu() {
  useEffect(() => subscribe<string>("menu:command", runMenuCommand), [])
}
