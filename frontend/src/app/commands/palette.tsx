import { defaultFilter } from "cmdk"
import { useMemo, useRef, useState } from "react"
import { useUiStore } from "@/app/ui-store"
import { browseTable } from "@/features/schema/schema-tree"
import { useSaveStore } from "@/features/sql/save-query"
import { useTabsStore } from "@/features/sql/tabs-store"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/shared/ui/command"
import { Kbd } from "@/shared/ui/kbd"
import { isMac } from "@/shared/lib/platform"
import { strings } from "@/shared/strings"
import {
  listSections,
  useCommandRegistry,
  type Command as Cmd,
} from "./registry"
import { HISTORY_VALUE, HistoryGroup, useHistory } from "./history-group"
import {
  RENAMING,
  SAVED_VALUE,
  SavedGroup,
  savedValue,
  useSaved,
} from "./saved-group"
import { COMMAND_PREFIX, formatShortcut } from "./shortcut"
import type { FoundRelation } from "./find-relations"
import { TABLE_VALUE, TableGroup, tableValue, useTables } from "./table-group"

// The button of the top bar that opens the palette has data-palette-trigger.
// When the palette closes and the element that had the focus before is gone or
// was none (a click does not focus a button in every webview), the focus goes
// to that button.
const PALETTE_TRIGGER = "[data-palette-trigger]"

const UNASKED_SAVED = 3

// The palette: a modal over the window, opened by Cmd/Ctrl+P (with Shift, for
// commands) and by the search button of the top bar.
//
// Running a command closes the palette first and runs the command after Radix
// has taken the focus trap down and the focus is back where it was. A command
// that opens a dialog then gets the focus into that dialog, and nothing moves
// it back to the old place afterwards.
export function CommandPalette() {
  const open = useUiStore((s) => s.paletteOpen)
  const setOpen = useUiStore((s) => s.setPaletteOpen)
  const opener = useRef<HTMLElement | null>(null)
  const pending = useRef<(() => void) | null>(null)

  function restoreFocus() {
    const target =
      opener.current?.isConnected && opener.current !== document.body
        ? opener.current
        : document.querySelector<HTMLElement>(PALETTE_TRIGGER)
    opener.current = null
    target?.focus()
  }

  function runPending() {
    const action = pending.current
    pending.current = null
    action?.()
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={strings.palette.label}
      description={strings.palette.description}
      data-command-palette=""
      onOpenAutoFocus={() => {
        // Radix has not moved the focus yet: this is the element that opened it.
        opener.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null
      }}
      // Escape in the field of a new name leaves the field, not the palette.
      onEscapeKeyDown={(event) => {
        if (document.activeElement?.closest(`[${RENAMING}]`)) {
          event.preventDefault()
        }
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        restoreFocus()
        runPending()
      }}
    >
      <PaletteBody
        onRun={(action) => {
          pending.current = action
          setOpen(false)
        }}
      />
    </CommandDialog>
  )
}

// The input, the list and the hints. It is mounted when the palette opens, so
// the search starts empty and `enabled` is read afresh every time.
//
// As in VS Code, text that starts with ">" finds commands; any other searches
// the tables, the saved and the past queries, and offers commands when there is
// none to show.
function PaletteBody({ onRun }: { onRun: (action: () => void) => void }) {
  const commands = useCommandRegistry((s) => s.commands)
  const sections = useMemo(() => listSections(commands), [commands])
  const query = useUiStore((s) => s.paletteQuery)
  const setQuery = useUiStore((s) => s.setPaletteQuery)
  const commandsOnly = query.startsWith(COMMAND_PREFIX)
  const found = useHistory(query.trim(), !commandsOnly)
  const kept = useSaved(query.trim(), !commandsOnly)
  const showHistory = found.entries.length > 0 && !commandsOnly
  const showSaved = kept.entries.length > 0 && !commandsOnly
  const tables = useTables(query.trim(), !commandsOnly)
  const showTables = tables.entries.length > 0
  // Before anything is typed, the three groups share the list.
  const moreSaved =
    showTables && query.trim() === "" && kept.entries.length > UNASKED_SAVED
  const savedEntries = moreSaved
    ? kept.entries.slice(0, UNASKED_SAVED)
    : kept.entries

  const input = useRef<HTMLInputElement>(null)
  const [renaming, setRenaming] = useState<number | null>(null)

  function openTable(entry: FoundRelation, browse: boolean) {
    const { connection, database } = tables
    if (!connection) return
    onRun(() => {
      if (browse && entry.canSelect) {
        browseTable(connection, database, entry.schema, entry.name)
      } else {
        useTabsStore.getState().openTable({
          connectionId: connection,
          database,
          schema: entry.schema,
          table: entry.name,
        })
      }
    })
  }

  function run(command: Cmd) {
    onRun(() => {
      try {
        command.run()
      } catch (error) {
        console.error(`Command ${command.id} failed`, error)
      }
    })
  }

  return (
    <Command
      label={strings.palette.label}
      // Alt+Enter on a table shows its structure instead of its rows, and F2 on
      // a saved query renames it.
      onKeyDown={(e) => {
        if (e.key !== "F2" && (e.key !== "Enter" || !e.altKey)) return
        const value = e.currentTarget
          .querySelector('[cmdk-item][data-selected="true"]')
          ?.getAttribute("data-value")
        if (e.key === "F2") {
          const query = savedEntries.find((q) => savedValue(q) === value)
          if (query && showSaved) setRenaming(query.id)
          return
        }
        const entry = tables.entries.find((t) => tableValue(t) === value)
        if (!entry) return
        e.preventDefault()
        openTable(entry, false)
      }}
      filter={(value, search, keywords) =>
        value.startsWith(TABLE_VALUE) ||
        value.startsWith(HISTORY_VALUE) ||
        value.startsWith(SAVED_VALUE)
          ? 1
          : defaultFilter(value, search.replace(/^>\s*/, ""), keywords)
      }
    >
      <CommandInput
        ref={input}
        // Back to the search: nothing is being renamed any more.
        onFocus={() => setRenaming(null)}
        value={query}
        onValueChange={setQuery}
        placeholder={
          commandsOnly
            ? strings.palette.placeholder
            : strings.palette.searchPlaceholder
        }
      />
      <CommandList aria-label={strings.palette.list}>
        <CommandEmpty>{strings.palette.empty}</CommandEmpty>
        {showTables && (
          <TableGroup
            entries={tables.entries}
            more={tables.more}
            onOpen={(entry) => openTable(entry, true)}
          />
        )}
        {showSaved && (
          <SavedGroup
            entries={savedEntries}
            more={moreSaved}
            renaming={renaming}
            onRename={(entry) => setRenaming(entry.id)}
            onRenamed={() => {
              setRenaming(null)
              input.current?.focus()
            }}
            onDelete={(entry) =>
              onRun(() => useSaveStore.setState({ deleting: entry }))
            }
            onOpen={(entry) =>
              onRun(() => {
                const tabs = useTabsStore.getState()
                // One tab per saved query: two would overwrite each other.
                const open = tabs.tabs.find(
                  (t) => t.kind === "query" && t.savedId === entry.id,
                )
                if (open) return tabs.setActive(open.id)
                tabs.openTab({
                  connectionId: entry.connectionId,
                  database: "",
                  queryText: entry.sql,
                  title: entry.name,
                  savedId: entry.id,
                })
              })
            }
          />
        )}
        {showHistory && (
          <HistoryGroup
            entries={found.entries}
            onOpen={(entry) =>
              onRun(() =>
                // It opens beside what is being typed, and does not run.
                useTabsStore.getState().openTab({
                  connectionId: found.connection ?? undefined,
                  database: entry.database,
                  queryText: entry.sql,
                }),
              )
            }
          />
        )}
        {(commandsOnly || (!showTables && found.none && kept.none)) &&
          sections.map((section) => (
            <CommandGroup key={section.id} heading={section.label}>
              {section.commands.map((command) => {
                const Icon = command.icon
                const shortcut = command.shortcut ?? command.shortcutHint
                return (
                  <CommandItem
                    key={command.id}
                    // The id is the value, so two commands with the same title
                    // are not taken for one. What the user types is matched
                    // against the title, the group and the keywords.
                    value={command.id}
                    keywords={[
                      command.title,
                      section.label,
                      ...(command.keywords ?? []),
                    ]}
                    onSelect={() => run(command)}
                  >
                    {Icon && <Icon aria-hidden="true" />}
                    <span className="min-w-0 flex-1 truncate">
                      {command.title}
                    </span>
                    {command.hint && (
                      <span className="shrink-0 text-ps-muted">
                        {command.hint}
                      </span>
                    )}
                    {shortcut && (
                      <CommandShortcut className={command.hint ? "ml-0" : ""}>
                        {formatShortcut(shortcut)}
                      </CommandShortcut>
                    )}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          ))}
      </CommandList>
      <div className="flex flex-none flex-wrap gap-4 border-t border-ps-line px-5 py-2 text-xs leading-4 text-ps-muted">
        {renaming !== null ? (
          <>
            <Hint keys={["↵"]}>{strings.palette.hintRename}</Hint>
            <Hint keys={["esc"]}>{strings.palette.hintCancel}</Hint>
          </>
        ) : (
          <>
            <Hint keys={["↑", "↓"]}>{strings.palette.hintMove}</Hint>
            <Hint keys={["↵"]}>
              {showTables || showHistory || showSaved
                ? strings.palette.hintOpen
                : strings.palette.hintRun}
            </Hint>
            {showTables && (
              <Hint keys={[isMac ? "⌥↵" : "Alt ↵"]}>
                {strings.palette.hintStructure}
              </Hint>
            )}
            {showSaved && (
              <Hint keys={["F2"]}>{strings.palette.hintRename}</Hint>
            )}
            <Hint keys={["esc"]}>{strings.palette.hintClose}</Hint>
          </>
        )}
      </div>
    </Command>
  )
}

function Hint({ keys, children }: { keys: string[]; children: string }) {
  return (
    <span className="flex items-center gap-1">
      {keys.map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
      {children}
    </span>
  )
}
