import { create } from "zustand"

// Which connection the user picked, and which one the backend has activated.
// Only keys live here: the connection itself is read from the connections query
// by key, so an edit shows up everywhere without a copy to keep in step.
interface ConnectionState {
  activeKey: string | null
  // The key the backend last confirmed as its active connection.
  activatedKey: string | null
  select: (key: string) => void
  markActivated: (key: string) => void
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  activeKey: null,
  activatedKey: null,
  select: (key) => set({ activeKey: key }),
  markActivated: (key) => set({ activatedKey: key }),
}))

// True once the backend has activated the connection that is selected now.
// Calls that need an active connection (the database list) wait for it.
export function useIsConnected(): boolean {
  return useConnectionStore(
    (s) => s.activatedKey !== null && s.activatedKey === s.activeKey,
  )
}
