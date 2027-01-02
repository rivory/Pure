import { create } from "zustand"
import { AI_ENABLED } from "@/shared/lib/features"

export type Mode = "sql" | "ask-ai"

// What the window shows. "loading" is the moment before the list of saved
// connections has answered, so that the Welcome screen never flashes for a user
// who has connections. It is decided once (see use-initial-view.ts).
export type View = "loading" | "first-run" | "app"

// Which of the connection dialogs is open from outside, if any.
export type ConnectionsDialog = "list" | "add" | null

// What the sidebar lists.
export type SidebarTab = "schema" | "saved" | "history"

export type SettingsSection = "general" | "shortcuts"

// State of the shell that no feature owns: the mode, the command palette, the
// connection dialogs the palette can open, the settings and the sidebar. Each is read by
// more than one component.
interface UiState {
  view: View
  setView: (view: View) => void

  // Ask AI cannot be entered while AI_ENABLED is false, whoever asks.
  mode: Mode
  setMode: (mode: Mode) => void

  paletteOpen: boolean
  setPaletteOpen: (open: boolean) => void
  // What is typed in the palette. ">" first means commands, as in VS Code.
  paletteQuery: string
  setPaletteQuery: (query: string) => void
  // Opens the palette with this typed; the same shortcut again closes it, and
  // the other one changes what it shows.
  togglePalette: (query?: string) => void

  connectionsDialog: ConnectionsDialog
  setConnectionsDialog: (dialog: ConnectionsDialog) => void

  settingsOpen: boolean
  setSettingsOpen: (open: boolean, section?: SettingsSection) => void
  // The section Settings opens on.
  settingsSection: SettingsSection

  // The sheet the sidebar is in a narrow window.
  sidebarSheetOpen: boolean
  setSidebarSheetOpen: (open: boolean) => void

  sidebarOpen: boolean
  setSidebarOpen: (open: boolean) => void
  sidebarTab: SidebarTab
  setSidebarTab: (tab: SidebarTab) => void
}

export const useUiStore = create<UiState>((set) => ({
  view: "loading",
  setView: (view) => set({ view }),

  mode: "sql",
  setMode: (mode) => {
    if (mode === "ask-ai" && !AI_ENABLED) return
    set({ mode })
  },

  paletteOpen: false,
  setPaletteOpen: (paletteOpen) =>
    set({ paletteOpen, ...(paletteOpen ? { paletteQuery: "" } : {}) }),
  paletteQuery: "",
  setPaletteQuery: (paletteQuery) => set({ paletteQuery }),
  togglePalette: (query = "") =>
    set((s) =>
      s.paletteOpen && s.paletteQuery.startsWith(">") === query.startsWith(">")
        ? { paletteOpen: false }
        : { paletteOpen: true, paletteQuery: query },
    ),

  connectionsDialog: null,
  setConnectionsDialog: (connectionsDialog) => set({ connectionsDialog }),

  settingsOpen: false,
  settingsSection: "general",
  setSettingsOpen: (settingsOpen, settingsSection = "general") =>
    set(settingsOpen ? { settingsOpen, settingsSection } : { settingsOpen }),

  sidebarSheetOpen: false,
  setSidebarSheetOpen: (sidebarSheetOpen) => set({ sidebarSheetOpen }),

  sidebarOpen: true,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  sidebarTab: "schema",
  setSidebarTab: (sidebarTab) => set({ sidebarTab }),
}))
