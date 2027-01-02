// Every TanStack Query key of the app, so that a query and the code that
// invalidates it cannot drift apart.
export const queryKeys = {
  connections: ["connections"] as const,
  // What the form shows of a root certificate, by its PEM text.
  certificate: (pem: string) => ["certificate", pem] as const,
  // Whether this computer has a keychain: known at startup, so it never changes.
  keychain: ["keychain"] as const,
  // Everything loaded for one connection (a prefix, used to invalidate).
  schema: (connectionKey: string | null) => ["schema", connectionKey] as const,
  // The database names of a connection's server.
  databaseNames: (connectionKey: string | null) =>
    ["schema", connectionKey, "databases"] as const,
  // The structure of one database; "" is the connection's own database.
  snapshot: (connectionKey: string | null, database: string) =>
    ["schema", connectionKey, "snapshot", database] as const,
  // What one table or view is made of, as of one reading of the structure.
  definitions: (
    connectionKey: string | null,
    database: string,
    oid: number,
    readAt: string,
  ) => ["schema", connectionKey, "definitions", database, oid, readAt] as const,
  // The past runs of a connection that hold a text.
  history: (connectionKey: string | null, needle: string) =>
    ["history", connectionKey, needle] as const,
  // The same, page after page.
  allHistory: (connectionKey: string, needle: string) =>
    ["history", connectionKey, needle, "all"] as const,
  // The first lines of an export, by what is asked.
  exportPreview: (spec: object) => ["export-preview", spec] as const,
  // The pg_dump for a database.
  dumpTools: (connectionKey: string, database: string) =>
    ["dump-tools", connectionKey, database] as const,
  // The saved queries that hold a text. `changes` counts the changes made to
  // them, so that an open list is read anew after each.
  saved: (connectionKey: string | null, needle: string, changes: number) =>
    ["saved", connectionKey, needle, changes] as const,
  // The first rows of a CSV file to import, by how it is read, and what can be
  // written in the table it goes into.
  csvPreview: (token: string, options: object) =>
    ["csv-preview", token, options] as const,
  csvTable: (target: object) => ["csv-table", target] as const,
  // The statement of an action on a table.
  tableAction: (spec: object) => ["table-action", spec] as const,
}
