import { create } from "zustand"

// Which connection the user picked, and which one the backend has activated.
// Only keys live here: the connection itself is read from the connections query
// by key, so an edit shows up everywhere without a copy to keep in step.
// The secret the backend asked for: the password of the database, or the SSH
// password or passphrase.
export type Missing = "password" | "ssh"

interface ConnectionState {
  activeKey: string | null
  // The key the backend last confirmed as its active connection.
  activatedKey: string | null
  // The selected connection whose password the backend does not know. It stays
  // set until the connection is activated or another one is selected, so the
  // user can come back to it after closing the prompt.
  passwordKey: string | null
  // Which secret that connection lacks.
  missing: Missing
  // Whether the password prompt is showing.
  passwordOpen: boolean
  select: (key: string) => void
  // Selects it, and tries again when it is the selected one and is not open: the
  // last attempt failed, or its password was not given.
  open: (key: string) => void
  // Changes when the selected connection is to be activated again.
  attempt: number
  markActivated: (key: string) => void
  // Asks for the password of the connection, and opens the prompt.
  requestPassword: (key: string, missing?: Missing) => void
  setPasswordOpen: (open: boolean) => void
  // Forgets the selection, for when the selected connection is deleted.
  clear: () => void
}

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  attempt: 0,
  activeKey: null,
  activatedKey: null,
  passwordKey: null,
  missing: "password",
  passwordOpen: false,
  // Selecting another connection ends a password request for this one.
  select: (key) =>
    set((s) => ({
      activeKey: key,
      ...(s.passwordKey === key
        ? {}
        : { passwordKey: null, passwordOpen: false }),
    })),
  open: (key) => {
    const { activeKey, activatedKey, passwordKey, attempt, select } = get()
    if (activeKey !== key) select(key)
    else if (passwordKey === key) set({ passwordOpen: true })
    else if (activatedKey !== key) set({ attempt: attempt + 1 })
  },
  markActivated: (key) =>
    set((s) => ({
      activatedKey: key,
      ...(s.passwordKey === key
        ? { passwordKey: null, passwordOpen: false }
        : {}),
    })),
  requestPassword: (key, missing = "password") =>
    set({ passwordKey: key, missing, passwordOpen: true }),
  setPasswordOpen: (passwordOpen) => set({ passwordOpen }),
  clear: () =>
    set({
      activeKey: null,
      activatedKey: null,
      passwordKey: null,
      passwordOpen: false,
    }),
}))

// True once the backend has activated the connection that is selected now.
// Calls that need an active connection (the database list) wait for it.
export function useIsConnected(): boolean {
  return useConnectionStore(
    (s) => s.activatedKey !== null && s.activatedKey === s.activeKey,
  )
}

// True when the selected connection waits for its password.
export function useNeedsPassword(): boolean {
  return useConnectionStore(
    (s) => s.passwordKey !== null && s.passwordKey === s.activeKey,
  )
}
