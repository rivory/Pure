import { create } from "zustand"

// The widths the user gave the columns of a result, in pixels of content, or
// "fit" for as wide as the longest value. They are kept for results with the
// same columns, so another page or another run keeps them; not after a restart.

export type Width = number | "fit"

export const MIN_WIDTH = 40
export const MAX_WIDTH = 2000
// A uuid column starts narrow: the first characters tell rows apart.
export const UUID_WIDTH = 104

export const resultKey = (columns: { name: string; typeName: string }[]) =>
  JSON.stringify(columns.map((c) => [c.name, c.typeName]))

export const useColumnWidths = create<{
  widths: Record<string, Record<number, Width>>
  setWidth: (key: string, column: number, width: Width) => void
}>()((set) => ({
  widths: {},
  setWidth: (key, column, width) =>
    set((s) => ({
      widths: {
        ...s.widths,
        [key]: {
          ...s.widths[key],
          [column]:
            width === "fit"
              ? width
              : Math.min(Math.max(width, MIN_WIDTH), MAX_WIDTH),
        },
      },
    })),
}))
