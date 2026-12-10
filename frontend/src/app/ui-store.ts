import { create } from "zustand"

// State of the shell that no feature owns: the search field of the title bar
// and the sidebar. Both are read by more than one component.
interface UiState {
  searchVisible: boolean
  setSearchVisible: (visible: boolean) => void
  toggleSearch: () => void

  sidebarOpen: boolean
  setSidebarOpen: (open: boolean) => void
}

export const useUiStore = create<UiState>((set) => ({
  searchVisible: false,
  setSearchVisible: (searchVisible) => set({ searchVisible }),
  toggleSearch: () => set((s) => ({ searchVisible: !s.searchVisible })),

  sidebarOpen: true,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
}))
