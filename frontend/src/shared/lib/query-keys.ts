// Every TanStack Query key of the app, so that a query and the code that
// invalidates it cannot drift apart.
export const queryKeys = {
  connections: ["connections"] as const,
  // Everything loaded for one connection (a prefix, used to invalidate).
  schema: (connectionKey: string | null) => ["schema", connectionKey] as const,
  databases: (connectionKey: string | null) =>
    ["schema", connectionKey, "databases"] as const,
}
