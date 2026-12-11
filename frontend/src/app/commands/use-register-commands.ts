import { useEffect } from "react"
import { useCommandRegistry, type Command } from "./registry"

// Registers the commands while the component is mounted. Pass an array that
// keeps its identity (a module constant, or one from useMemo): a new array on
// every render would register and remove them on every render. Safe under
// StrictMode, which mounts twice: the ids are keys, so nothing is doubled.
export function useRegisterCommands(commands: readonly Command[]) {
  useEffect(() => useCommandRegistry.getState().register(commands), [commands])
}
