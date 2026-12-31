import type { model, Snapshot } from "@/api"

// Go sends the uuid as a string although the generated type says number[].
export function makeConnection(
  overrides: Partial<Omit<model.Connection, "uuid">> & { uuid?: string } = {},
): model.Connection {
  const { uuid = "uuid-1", ...rest } = overrides
  return {
    id: 1,
    uuid: uuid as unknown as number[],
    name: "Local",
    type: "postgres",
    host: "localhost",
    port: 5432,
    username: "postgres",
    database: "postgres",
    sslMode: "",
    sslRootCert: "",
    savePassword: true,
    readOnly: false,
    production: false,
    statementTimeout: 0,
    ssh: { enabled: false, host: "", port: 0, user: "", auth: "", keyPath: "" },
    ...rest,
  } as model.Connection
}

// A schema snapshot, from a list of schemas: each has a name and tables, each
// table a name and columns (a name is enough for a column).
export function makeSnapshot(
  schemas: Array<{
    name: string
    system?: boolean
    objects?: Array<{ name: string; kind: string; args?: string[] }>
    tables?: Array<{
      name: string
      kind?: string
      columns?: string[]
      definition?: string
    }>
  }> = [],
  database = "postgres",
): Snapshot {
  return {
    database,
    readAt: "2026-01-01T00:00:00Z",
    foreignKeys: [],
    schemas: schemas.map((s) => ({
      name: s.name,
      system: s.system ?? false,
      objects: s.objects ?? [],
      relations: (s.tables ?? []).map((t, i) => ({
        oid: i + 1,
        name: t.name,
        kind: t.kind ?? "table",
        parentSchema: "",
        parent: "",
        rows: null,
        canSelect: true,
        definition: t.definition,
        columns: (t.columns ?? ["id"]).map((c) => ({
          name: c,
          type: "text",
          notNull: false,
        })),
        constraints: [],
        indexes: [],
      })),
    })),
  } as unknown as Snapshot
}
