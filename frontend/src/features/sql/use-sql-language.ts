import { useMemo } from "react"
import { PostgreSQL, sql } from "@codemirror/lang-sql"
import { treeScope, useExpandStore } from "@/features/schema/expand-store"
import { useSnapshotFor } from "@/features/schema/queries"
import { schemaOptions, shownSchema } from "@/features/schema/tree-rows"
import { completeColumns } from "./column-completion"
import { schemaNamespace } from "./schema-namespace"

// The editor's language for a tab: PostgreSQL, completing from the schema of the
// tab's connection and database. The tables of the schema the sidebar shows are
// offered by their short name, and the columns of the tables a statement names
// without a prefix. Until the schema is read there are only the
// keywords.
export function useSqlLanguage(connectionKey: string | null, database: string) {
  const { data: snapshot } = useSnapshotFor(connectionKey, database)
  const showSystem = useExpandStore((s) => s.showSystem)
  const chosen = useExpandStore(
    (s) => s.schema[treeScope(connectionKey, database)],
  )
  const shown = snapshot
    ? shownSchema(schemaOptions(snapshot, showSystem), chosen)
    : ""

  return useMemo(
    () => [
      sql({
        dialect: PostgreSQL,
        upperCaseKeywords: true,
        ...(snapshot
          ? {
              schema: schemaNamespace(snapshot, shown),
              defaultSchema: shown || undefined,
            }
          : {}),
      }),
      ...(snapshot
        ? [
            PostgreSQL.language.data.of({
              autocomplete: completeColumns(snapshot, shown),
            }),
          ]
        : []),
    ],
    [snapshot, shown],
  )
}
