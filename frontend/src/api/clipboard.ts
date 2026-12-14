import { ClipboardSetText } from "../../wailsjs/runtime/runtime"

// setText puts text on the system clipboard. Unlike navigator.clipboard, it
// works after waiting for the backend, when the click is no longer "recent".
export async function setText(text: string): Promise<void> {
  if (!(await ClipboardSetText(text))) {
    throw new Error("The clipboard did not take the text.")
  }
}
