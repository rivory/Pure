import { isMac } from "@/shared/lib/platform"
import { strings } from "@/shared/strings"

const text = strings.settings.shortcuts

// The keys of the app, for Settings to list. Only what works is here.
const keys = (mac: string, other: string) => (isMac ? mac : other)

export const shortcuts: {
  title: string
  rows: { name: string; keys: string }[]
}[] = [
  {
    title: text.groups.query,
    rows: [
      { name: text.run, keys: keys("⌘↵", "Ctrl ↵") },
      { name: text.runAll, keys: keys("⇧⌘↵", "Ctrl Shift ↵") },
      { name: text.cancel, keys: keys("⌘.", "Ctrl .") },
      { name: text.format, keys: keys("⇧⌥F", "Shift Alt F") },
      { name: text.complete, keys: keys("⌥esc", "Alt esc") },
      { name: text.save, keys: keys("⌘S", "Ctrl S") },
      { name: text.saveAs, keys: keys("⇧⌘S", "Ctrl Shift S") },
      { name: text.renameSaved, keys: "F2" },
    ],
  },
  {
    title: text.groups.results,
    rows: [
      { name: text.editCell, keys: "F2" },
      { name: text.deleteRows, keys: keys("⌫", "Del") },
      { name: text.copyRows, keys: keys("⌘C", "Ctrl C") },
      { name: text.export, keys: keys("⌘E", "Ctrl E") },
    ],
  },
  {
    title: text.groups.app,
    rows: [
      { name: text.search, keys: keys("⌘P", "Ctrl P") },
      { name: text.commands, keys: keys("⇧⌘P", "Ctrl Shift P") },
      { name: text.newTab, keys: keys("⌘N", "Ctrl N") },
      { name: text.closeTab, keys: keys("⌘W", "Ctrl W") },
      { name: text.reopenTab, keys: keys("⇧⌘T", "Ctrl Shift T") },
      { name: text.sidebar, keys: keys("⌘B", "Ctrl B") },
      { name: text.settings, keys: keys("⌘,", "Ctrl ,") },
    ],
  },
]
