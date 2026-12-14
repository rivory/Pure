import { isMac } from "@/shared/lib/platform"
import type { Shortcut } from "./registry"

const keyNames: Record<string, string> = {
  enter: "↵",
  escape: "esc",
  arrowup: "↑",
  arrowdown: "↓",
}

// The text of a keycap: ⌘N, ⇧⌘P on macOS; Ctrl N, Ctrl Shift P elsewhere.
export function formatShortcut(shortcut: Shortcut, mac: boolean = isMac) {
  const key = keyNames[shortcut.key] ?? shortcut.key.toUpperCase()
  if (mac) {
    return `${shortcut.alt ? "⌥" : ""}${shortcut.shift ? "⇧" : ""}⌘${key}`
  }
  return `Ctrl ${shortcut.alt ? "Alt " : ""}${shortcut.shift ? "Shift " : ""}${key}`
}

// The shortcuts of the palette itself, as in VS Code: one to search, one for
// commands. The palette tells them apart by the ">" its text starts with.
export const searchShortcut: Shortcut = { key: "p" }
export const commandsShortcut: Shortcut = { key: "p", shift: true }
export const COMMAND_PREFIX = ">"
