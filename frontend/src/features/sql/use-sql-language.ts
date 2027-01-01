import { useMemo } from "react"
import { PostgreSQL, sql } from "@codemirror/lang-sql"
import { useSnapshotFor } from "@/features/schema/queries"
import { useShownSchema } from "@/features/schema/use-shown-schema"
import { completeColumns } from "./column-completion"
import { schemaNamespace } from "./schema-namespace"

// The editor's language for a tab: PostgreSQL, completing from the schema of the
// tab's connection and database. The tables of the schema the sidebar shows are
// offered by their short name, and the columns of the tables a statement names
// without a prefix. Until the schema is read there are only the
// keywords.
export function useSqlLanguage(connectionKey: string | null, database: string) {
  const { data: snapshot } = useSnapshotFor(connectionKey, database)
  const shown = useShownSchema(connectionKey, database, snapshot)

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
