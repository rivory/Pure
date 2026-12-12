import { create } from "zustand"

// What the user chooses. "system" follows the "reduce motion" setting of the
// computer; the three others override it.
//   full  things move a little to show what changed
//   calm  fades only, no movement (what the system setting gets)
//   off   nothing moves
export type Motion = "system" | "full" | "calm" | "off"

// What the page does: the choice with "system" resolved.
export type MotionLevel = "full" | "calm" | "off"

const STORAGE_KEY = "motion"
const SYSTEM_QUERY = "(prefers-reduced-motion: reduce)"

// The saved choice. A missing or unknown value follows the system. "reduced" is
// what the first version saved for what is now Calm.
export function readStoredMotion(): Motion {
  const stored = localStorage.getItem(STORAGE_KEY)
  if (stored === "reduced") return "calm"
  return stored === "full" || stored === "calm" || stored === "off"
    ? stored
    : "system"
}

export function resolveMotion(motion: Motion): MotionLevel {
  if (motion !== "system") return motion
  return window.matchMedia(SYSTEM_QUERY).matches ? "calm" : "full"
}

// Puts the level on <html> as data-motion: what style.css reads.
function applyMotion(level: MotionLevel) {
  document.documentElement.dataset.motion = level
}

interface MotionState {
  motion: Motion
  // The level the page is at now. Code that animates in JavaScript reads it here
  // instead of the DOM.
  level: MotionLevel
  setMotion: (motion: Motion) => void
}

const initial = readStoredMotion()

export const useMotionStore = create<MotionState>((set) => ({
  motion: initial,
  level: resolveMotion(initial),
  setMotion: (motion) => set({ motion, level: resolveMotion(motion) }),
}))

// As in the theme store: the page is set when the module loads, then follows
// the store and the system setting.
applyMotion(useMotionStore.getState().level)
useMotionStore.subscribe((state, previous) => {
  if (state.motion !== previous.motion) {
    localStorage.setItem(STORAGE_KEY, state.motion)
  }
  if (state.level !== previous.level) applyMotion(state.level)
})
window.matchMedia(SYSTEM_QUERY).addEventListener("change", () => {
  const { motion } = useMotionStore.getState()
  useMotionStore.setState({ level: resolveMotion(motion) })
})
