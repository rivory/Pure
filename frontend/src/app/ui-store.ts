import { create } from "zustand"
import { AI_ENABLED } from "@/shared/lib/features"

export type Mode = "sql" | "ask-ai"

// State of the shell that no feature owns: the mode, the search field of the
// top bar and the sidebar. Each is read by more than one component.
interface UiState {
  // Ask AI cannot be entered while AI_ENABLED is false, whoever asks.
  mode: Mode
  setMode: (mode: Mode) => void

  searchVisible: boolean
  setSearchVisible: (visible: boolean) => void
  toggleSearch: () => void

  sidebarOpen: boolean
  setSidebarOpen: (open: boolean) => void
}

export const useUiStore = create<UiState>((set) => ({
  mode: "sql",
  setMode: (mode) => {
    if (mode === "ask-ai" && !AI_ENABLED) return
    set({ mode })
  },

  searchVisible: false,
  setSearchVisible: (searchVisible) => set({ searchVisible }),
  toggleSearch: () => set((s) => ({ searchVisible: !s.searchVisible })),

  sidebarOpen: true,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
}))
