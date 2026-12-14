import { toastSuccess } from "@/shared/toast"

// Puts text on the clipboard and says so.
export async function copy(value: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    toastSuccess(done)
  } catch {
    // No clipboard: the value is on screen.
  }
}
