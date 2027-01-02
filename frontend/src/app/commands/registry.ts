import type { LucideIcon } from "lucide-react"
import { create } from "zustand"
import { AI_ENABLED } from "@/shared/lib/features"
import { strings } from "@/shared/strings"

// The groups of the palette, in the order they are shown. A later stage that
// needs another group (tables, saved queries, settings) adds it here with its
// label in strings.ts.
export const commandGroups = [
  { id: "tabs", label: strings.commands.groups.tabs },
  { id: "connections", label: strings.commands.groups.connections },
  { id: "view", label: strings.commands.groups.view },
] as const

export type CommandGroupId = (typeof commandGroups)[number]["id"]

// A shortcut is always Cmd (macOS) or Ctrl (elsewhere) plus a key. Both work on
// every system, as they always did.
export interface Shortcut {
  // The key as KeyboardEvent.key gives it, lower case.
  key: string
  shift?: boolean
  alt?: boolean
}

export interface Command {
  // Unique and stable. Registering the same id again replaces the command.
  id: string
  group: CommandGroupId
  title: string
  // A short note shown at the right of the row.
  hint?: string
  // Extra words the search matches besides the title and the group.
  keywords?: readonly string[]
  icon?: LucideIcon
  // A shortcut the window listener runs (see use-shortcuts.ts).
  shortcut?: Shortcut
  // A shortcut that something else handles (the query pane listens for
  // Cmd+Enter itself). Shown as a keycap, never run from here.
  shortcutHint?: Shortcut
  // True for the commands that talk to the AI. They are dropped while
  // AI_ENABLED is false.
  requiresAi?: boolean
  // Called after the palette has closed. Must not call a query or the AI
  // unless that is what the command is for.
  run: () => void
  // Defaults to true. Read when the palette opens and when a shortcut is
  // pressed.
  enabled?: () => boolean
}

interface RegistryState {
  commands: Readonly<Record<string, Command>>
  // Adds the commands and returns a function that removes exactly these.
  register: (commands: readonly Command[]) => () => void
}

export const useCommandRegistry = create<RegistryState>((set) => ({
  commands: {},

  register: (added) => {
    const accepted = added.filter((c) => AI_ENABLED || !c.requiresAi)
    set(({ commands }) => {
      const next = { ...commands }
      for (const command of accepted) next[command.id] = command
      return { commands: next }
    })

    return () =>
      set(({ commands }) => {
        const next = { ...commands }
        for (const command of accepted) {
          // Only remove what this call put there: the same id may have been
          // registered again by someone else in the meantime.
          if (next[command.id] === command) delete next[command.id]
        }
        return { commands: next }
      })
  },
}))

const isEnabled = (command: Command) => command.enabled?.() ?? true

export interface CommandSection {
  id: CommandGroupId
  label: string
  commands: Command[]
}

// The enabled commands, in sections in the order of commandGroups. Within a
// section they keep the order they were registered in. Empty sections are left
// out.
export function listSections(
  commands: Readonly<Record<string, Command>>,
): CommandSection[] {
  const enabled = Object.values(commands).filter(isEnabled)
  return commandGroups
    .map((group) => ({
      id: group.id,
      label: group.label,
      commands: enabled.filter((c) => c.group === group.id),
    }))
    .filter((section) => section.commands.length > 0)
}

// The command with this id. When it is not enabled, the enabled one that has its
// key now, if any: while a file is written, Cmd+E shows its progress.
export function findById(
  commands: Readonly<Record<string, Command>>,
  id: string,
): Command | undefined {
  const command = commands[id] as Command | undefined
  if (!command || isEnabled(command)) return command
  const { shortcut } = command
  return (
    shortcut &&
    findByShortcut(commands, {
      key: shortcut.key,
      shiftKey: !!shortcut.shift,
      altKey: !!shortcut.alt,
    })
  )
}

// The enabled command a key press is the shortcut of, if any. The caller has
// checked that Cmd or Ctrl is down.
export function findByShortcut(
  commands: Readonly<Record<string, Command>>,
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey">,
): Command | undefined {
  const key = event.key.toLowerCase()
  return Object.values(commands).find(
    (c) =>
      c.shortcut !== undefined &&
      c.shortcut.key === key &&
      !!c.shortcut.shift === event.shiftKey &&
      !!c.shortcut.alt === event.altKey &&
      isEnabled(c),
  )
}
