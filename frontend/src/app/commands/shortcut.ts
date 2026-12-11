import { isMac } from "@/shared/lib/platform"
import type { Shortcut } from "./registry"

const keyNames: Record<string, string> = {
  enter: "↵",
  escape: "esc",
  arrowup: "↑",
  arrowdown: "↓",
}

// The text of a keycap: ⌘T, ⇧⌘T on macOS; Ctrl T, Ctrl Shift T elsewhere.
export function formatShortcut(shortcut: Shortcut, mac: boolean = isMac) {
  const key = keyNames[shortcut.key] ?? shortcut.key.toUpperCase()
  if (mac) {
    return `${shortcut.alt ? "⌥" : ""}${shortcut.shift ? "⇧" : ""}⌘${key}`
  }
  return `Ctrl ${shortcut.alt ? "Alt " : ""}${shortcut.shift ? "Shift " : ""}${key}`
}

// The shortcut of the palette itself.
export const paletteShortcut: Shortcut = { key: "k" }
