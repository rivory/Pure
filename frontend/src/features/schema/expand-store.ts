import { create } from "zustand"

// Which rows of the tree are open, by connection and database, so that coming
// back to a database finds the tree as it was left. The filter and the system
// toggle are here too; none of it is saved across restarts.
interface ExpandState {
  open: Record<string, string[]>
  showSystem: boolean
  filter: string
  // The schema chosen in the select, by scope.
  schema: Record<string, string>
  setSchema: (scope: string, schema: string) => void
  toggle: (scope: string, id: string) => void
  setOpen: (scope: string, id: string, open: boolean) => void
  setShowSystem: (show: boolean) => void
  setFilter: (filter: string) => void
}

// The scope of a tree: the connection and the database.
export const treeScope = (connectionKey: string | null, database: string) =>
  `${connectionKey ?? ""}|${database}`

export const useExpandStore = create<ExpandState>((set) => ({
  open: {},
  showSystem: false,
  filter: "",
  schema: {},
  setSchema: (scope, name) =>
    set(({ schema }) => ({ schema: { ...schema, [scope]: name } })),
  toggle: (scope, id) =>
    set(({ open }) => {
      const ids = open[scope] ?? []
      return {
        open: {
          ...open,
          [scope]: ids.includes(id)
            ? ids.filter((x) => x !== id)
            : [...ids, id],
        },
      }
    }),
  setOpen: (scope, id, isOpen) =>
    set(({ open }) => {
      const ids = (open[scope] ?? []).filter((x) => x !== id)
      return { open: { ...open, [scope]: isOpen ? [...ids, id] : ids } }
    }),
  setShowSystem: (showSystem) => set({ showSystem }),
  setFilter: (filter) => set({ filter }),
}))
