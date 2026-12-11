import { create } from "zustand"

export type Theme = "light" | "dark"

// The theme is stored as the plain string "light" or "dark" under this key, as
// it always was. Zustand's persist middleware is not used: it would store a JSON
// object, and a saved "light" must keep working.
const STORAGE_KEY = "theme"

// The saved theme. A missing or unknown value is the dark theme.
export function readStoredTheme(): Theme {
  return localStorage.getItem(STORAGE_KEY) === "light" ? "light" : "dark"
}

// Puts the theme on the page and saves it.
function applyTheme(theme: Theme) {
  const root = document.documentElement
  root.classList.remove("light", "dark")
  root.classList.add(theme)

  localStorage.setItem(STORAGE_KEY, theme)
}

interface ThemeState {
  theme: Theme
  setTheme: (theme: Theme) => void
  toggle: () => void
}

export const useThemeStore = create<ThemeState>((set) => ({
  theme: readStoredTheme(),
  setTheme: (theme) => set({ theme }),
  toggle: () =>
    set(({ theme }) => ({ theme: theme === "dark" ? "light" : "dark" })),
}))

// The page follows the store. Doing it here, when the module loads, puts the
// class on the page before React renders, so that there is no flash of the
// wrong theme.
applyTheme(useThemeStore.getState().theme)
useThemeStore.subscribe((state, previous) => {
  if (state.theme !== previous.theme) applyTheme(state.theme)
})

// The hook components use; it has the shape of the old theme context.
export function useTheme() {
  const theme = useThemeStore((s) => s.theme)
  const setTheme = useThemeStore((s) => s.setTheme)
  const toggle = useThemeStore((s) => s.toggle)

  return { theme, setTheme, toggle }
}
