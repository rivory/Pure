import { create } from "zustand"

// "system" follows the "reduce motion" setting of the computer; the two others
// override it.
export type Motion = "system" | "full" | "reduced"

const STORAGE_KEY = "motion"
const SYSTEM_QUERY = "(prefers-reduced-motion: reduce)"

// The saved choice. A missing or unknown value follows the system.
export function readStoredMotion(): Motion {
  const stored = localStorage.getItem(STORAGE_KEY)
  return stored === "full" || stored === "reduced" ? stored : "system"
}

// Puts data-motion="full" or "reduced" on <html>: the one thing style.css reads.
function applyMotion(motion: Motion) {
  const reduced =
    motion === "reduced" ||
    (motion === "system" && window.matchMedia(SYSTEM_QUERY).matches)
  document.documentElement.dataset.motion = reduced ? "reduced" : "full"
}

interface MotionState {
  motion: Motion
  setMotion: (motion: Motion) => void
}

export const useMotionStore = create<MotionState>((set) => ({
  motion: readStoredMotion(),
  setMotion: (motion) => set({ motion }),
}))

// As in the theme store: the page is set when the module loads, then follows
// the store and the system setting.
applyMotion(useMotionStore.getState().motion)
useMotionStore.subscribe((state, previous) => {
  if (state.motion === previous.motion) return
  localStorage.setItem(STORAGE_KEY, state.motion)
  applyMotion(state.motion)
})
window
  .matchMedia(SYSTEM_QUERY)
  .addEventListener("change", () =>
    applyMotion(useMotionStore.getState().motion),
  )
