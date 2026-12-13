import { LoadTabs, SaveTabs } from "../../wailsjs/go/app/TabsAPI"
import type { model } from "../../wailsjs/go/models"
import { call } from "./call"

// loadTabs returns the query tabs saved last, in their order.
export function loadTabs(): Promise<model.Tab[]> {
  return call(() => LoadTabs())
}

// saveTabs replaces the saved tabs with these.
export function saveTabs(tabs: model.Tab[]): Promise<void> {
  return call(() => SaveTabs(tabs))
}
