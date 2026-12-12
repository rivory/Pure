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
  databases: (connectionKey: string | null) =>
    ["schema", connectionKey, "databases"] as const,
}
