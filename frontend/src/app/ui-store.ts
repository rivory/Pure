import { create } from "zustand"
import { AI_ENABLED } from "@/shared/lib/features"

export type Mode = "sql" | "ask-ai"

// Which of the connection dialogs is open from outside, if any.
export type ConnectionsDialog = "list" | "add" | null

// State of the shell that no feature owns: the mode, the command palette, the
// connection dialogs the palette can open, the settings and the sidebar. Each is read by
// more than one component.
interface UiState {
  // Ask AI cannot be entered while AI_ENABLED is false, whoever asks.
  mode: Mode
  setMode: (mode: Mode) => void

  paletteOpen: boolean
  setPaletteOpen: (open: boolean) => void
  togglePalette: () => void

  connectionsDialog: ConnectionsDialog
  setConnectionsDialog: (dialog: ConnectionsDialog) => void

  settingsOpen: boolean
  setSettingsOpen: (open: boolean) => void

  sidebarOpen: boolean
  setSidebarOpen: (open: boolean) => void
}

export const useUiStore = create<UiState>((set) => ({
  mode: "sql",
  setMode: (mode) => {
    if (mode === "ask-ai" && !AI_ENABLED) return
    set({ mode })
  },

  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  togglePalette: () => set((s) => ({ paletteOpen: !s.paletteOpen })),

  connectionsDialog: null,
  setConnectionsDialog: (connectionsDialog) => set({ connectionsDialog }),

  settingsOpen: false,
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

  sidebarOpen: true,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
}))
