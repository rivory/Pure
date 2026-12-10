import { useTabsStore } from "@/features/sql/tabs-store"
import { strings } from "@/shared/strings"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"

// Picks the active tab from a list of all of them (the breadcrumb of the page).
export function TabSelect() {
  const tabs = useTabsStore((s) => s.tabs)
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const setActive = useTabsStore((s) => s.setActive)

  return (
    <Select value={activeTabId} onValueChange={setActive}>
      <SelectTrigger className="h-8 w-[200px]">
        <SelectValue placeholder={strings.sql.selectQuery} />
      </SelectTrigger>
      <SelectContent>
        {tabs.map((tab) => (
          <SelectItem key={tab.id} value={tab.id}>
            {tab.title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
