import {
  Cable,
  PanelLeft,
  Plus,
  PlugZap,
  Settings,
  SunMoon,
} from "lucide-react"
import { useUiStore } from "@/app/ui-store"
import { useThemeStore } from "@/features/settings/theme-store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { strings } from "@/shared/strings"
import type { Command } from "./registry"
import { useRegisterCommands } from "./use-register-commands"

// The commands of the app today. None of them runs a query or calls the AI.
// Later stages register theirs (a table, a saved query, Shortcuts) by
// calling useRegisterCommands where the thing they open lives.
export const appCommands: readonly Command[] = [
  {
    id: "tabs.new",
    group: "tabs",
    title: strings.commands.newTab.title,
    keywords: strings.commands.newTab.keywords,
    icon: Plus,
    shortcut: { key: "t" },
    run: () => useTabsStore.getState().addTab(),
  },
  {
    id: "connections.switch",
    group: "connections",
    title: strings.commands.switchConnection.title,
    keywords: strings.commands.switchConnection.keywords,
    icon: Cable,
    run: () => useUiStore.getState().setConnectionsDialog("list"),
  },
  {
    id: "connections.new",
    group: "connections",
    title: strings.commands.newConnection.title,
    keywords: strings.commands.newConnection.keywords,
    icon: PlugZap,
    run: () => useUiStore.getState().setConnectionsDialog("add"),
  },
  {
    id: "view.theme",
    group: "view",
    title: strings.commands.toggleTheme.title,
    keywords: strings.commands.toggleTheme.keywords,
    icon: SunMoon,
    run: () => useThemeStore.getState().toggle(),
  },
  {
    id: "view.settings",
    group: "view",
    title: strings.commands.settings.title,
    keywords: strings.commands.settings.keywords,
    icon: Settings,
    shortcut: { key: "," },
    run: () => useUiStore.getState().setSettingsOpen(true),
  },
  {
    id: "view.sidebar",
    group: "view",
    title: strings.commands.toggleSidebar.title,
    keywords: strings.commands.toggleSidebar.keywords,
    icon: PanelLeft,
    // The sidebar listens for Cmd/Ctrl+B itself, so this is only shown.
    shortcutHint: { key: "b" },
    run: () => {
      const { sidebarOpen, setSidebarOpen } = useUiStore.getState()
      setSidebarOpen(!sidebarOpen)
    },
  },
]

export function useAppCommands() {
  useRegisterCommands(appCommands)
}
