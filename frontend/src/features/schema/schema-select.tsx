import { useConnectionStore } from "@/features/connections/store"
import { strings } from "@/shared/strings"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
import { treeScope, useExpandStore } from "./expand-store"
import { useSnapshot } from "./queries"
import { schemaOptions, shownSchema } from "./tree-rows"

// The schema of the database the tree lists. It shows nothing until the
// database has been read. Choosing one changes the tree only: a query still
// finds unqualified names through the search_path.
export function SchemaSelect({ database }: { database: string }) {
  const activeKey = useConnectionStore((s) => s.activeKey)
  const scope = treeScope(activeKey, database)
  const { data: snapshot } = useSnapshot(database)
  const showSystem = useExpandStore((s) => s.showSystem)
  const chosen = useExpandStore((s) => s.schema[scope])

  if (!snapshot) return null
  const options = schemaOptions(snapshot, showSystem)
  if (options.length === 0) return null

  return (
    <Select
      value={shownSchema(options, chosen)}
      onValueChange={(name) => useExpandStore.getState().setSchema(scope, name)}
    >
      <SelectTrigger
        aria-label={strings.schema.schemaLabel}
        className="h-8 flex-none text-sm"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.name} value={option.name}>
            <span className={option.count === 0 ? "text-ps-muted" : undefined}>
              {option.name}
            </span>
            <span className="ml-2 font-mono text-xs text-ps-muted">
              {option.count}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
