import {
  Cable,
  PanelLeft,
  Plus,
  PlugZap,
  RotateCcw,
  Save,
  Settings,
  SunMoon,
  Waypoints,
  X,
} from "lucide-react"
import { useUiStore } from "@/app/ui-store"
import { activeTarget, useRelationsStore } from "@/features/relations/store"
import { useThemeStore } from "@/features/settings/theme-store"
import { requestCloseTab } from "@/features/sql/close-tab"
import { saveTab } from "@/features/sql/save-query"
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
    shortcut: { key: "n" },
    run: () => useTabsStore.getState().addTab(),
  },
  // Enabled with one tab too, where it does nothing: the key must not reach
  // the window and close it.
  {
    id: "tabs.close",
    group: "tabs",
    title: strings.commands.closeTab.title,
    keywords: strings.commands.closeTab.keywords,
    icon: X,
    shortcut: { key: "w" },
    run: () => requestCloseTab(useTabsStore.getState().activeTabId),
  },
  {
    id: "tabs.reopen",
    group: "tabs",
    title: strings.commands.reopenTab.title,
    keywords: strings.commands.reopenTab.keywords,
    icon: RotateCcw,
    shortcut: { key: "t", shift: true },
    enabled: () => useTabsStore.getState().closed.length > 0,
    run: () => useTabsStore.getState().reopenTab(),
  },
  {
    id: "tabs.save",
    group: "tabs",
    title: strings.commands.save.title,
    keywords: strings.commands.save.keywords,
    icon: Save,
    shortcut: { key: "s" },
    run: () => void saveTab(),
  },
  {
    id: "tabs.saveAs",
    group: "tabs",
    title: strings.commands.saveAs.title,
    keywords: strings.commands.saveAs.keywords,
    icon: Save,
    shortcut: { key: "s", shift: true },
    run: () => void saveTab(true),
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
    id: "view.relations",
    group: "view",
    title: strings.commands.showRelations.title,
    keywords: strings.commands.showRelations.keywords,
    icon: Waypoints,
    shortcut: { key: "m", shift: true },
    enabled: () => activeTarget() !== null,
    run: () => {
      const target = activeTarget()
      if (target) useRelationsStore.getState().open(target)
    },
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
