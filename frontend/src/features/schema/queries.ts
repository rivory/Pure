import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { schema, type Relation, type Snapshot } from "@/api"
import {
  useConnectionStore,
  useIsConnected,
} from "@/features/connections/store"
import { queryKeys } from "@/shared/lib/query-keys"

// The structure of one database of the selected connection ("" is the
// connection's own). The backend keeps the snapshot until it is refreshed, so
// it is read once per database and not again by the interface. It waits until
// the backend has activated the connection, which happens after a restart.
//
// Errors are shown by the tree (with the code and a Retry), not as toasts.
export function useSnapshot(database: string) {
  const activeKey = useConnectionStore((s) => s.activeKey)

  return useSnapshotFor(activeKey, database)
}

// The same for any connection: a tab keeps its own, whichever is selected.
export function useSnapshotFor(connectionKey: string | null, database: string) {
  const activeKey = useConnectionStore((s) => s.activeKey)
  const connected = useIsConnected()

  return useQuery({
    queryKey: queryKeys.snapshot(connectionKey, database),
    queryFn: () => schema.getSnapshot(connectionKey ?? "", database),
    // A connection that is not the selected one has a session, so it was
    // activated already.
    enabled:
      connectionKey !== null && (connectionKey !== activeKey || connected),
    staleTime: Infinity,
    // Every reading has another time in it, so comparing it with the one before,
    // value by value, would save nothing and takes 0.1 s on 10,000 tables.
    structuralSharing: false,
    meta: { silent: true },
  })
}

// The constraints, the indexes and the SELECT of one relation of a snapshot. They
// are read again after the snapshot was.
export function useDefinitions(
  connectionKey: string,
  database: string,
  snapshot: Snapshot | undefined,
  relation: Relation | undefined,
) {
  const queryKey = queryKeys.definitions(
    connectionKey,
    database,
    relation?.oid ?? 0,
    String(snapshot?.readAt ?? ""),
  )
  // All of the key but the time of the reading.
  const table = (key: readonly unknown[]) => key.slice(0, -1).join("|")

  return useQuery({
    queryKey,
    queryFn: () =>
      schema.getDefinitions(connectionKey, database, relation?.oid ?? 0),
    enabled: relation !== undefined,
    staleTime: Infinity,
    // Those of the same table stay on screen while they are read again.
    placeholderData: (before, query) =>
      query && table(query.queryKey) === table(queryKey) ? before : undefined,
    meta: { silent: true },
  })
}

// The names of the databases of the selected connection's server.
export function useDatabaseNames() {
  const activeKey = useConnectionStore((s) => s.activeKey)
  const connected = useIsConnected()

  return useQuery({
    queryKey: queryKeys.databaseNames(activeKey),
    queryFn: () => schema.listDatabaseNames(activeKey ?? ""),
    enabled: connected && activeKey !== null,
    staleTime: 60_000,
    meta: { silent: true },
  })
}

// Reads a database again, bypassing the backend's copy, and puts the answer in
// the cache. What is read is given to mutate, and not to the hook: the user can
// select another database before the answer is there.
export function useRefreshSnapshot() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (of: { connectionKey: string; database: string }) =>
      schema.getSnapshot(of.connectionKey, of.database, true),
    onSuccess: (snapshot: Snapshot, of) => {
      client.setQueryData(
        queryKeys.snapshot(of.connectionKey, of.database),
        snapshot,
      )
    },
  })
}
