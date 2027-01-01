import type { Snapshot } from "@/api"
import { treeScope, useExpandStore } from "./expand-store"
import { schemaOptions, shownSchema } from "./tree-rows"

// The schema the sidebar shows for a database, "" until its structure is read.
export function useShownSchema(
  connectionKey: string | null,
  database: string,
  snapshot: Snapshot | undefined,
): string {
  const showSystem = useExpandStore((s) => s.showSystem)
  const chosen = useExpandStore(
    (s) => s.schema[treeScope(connectionKey, database)],
  )
  return snapshot
    ? shownSchema(schemaOptions(snapshot, showSystem), chosen)
    : ""
}
