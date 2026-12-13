import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { schema, type Snapshot } from "@/api"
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
// the cache.
export function useRefreshSnapshot(database: string) {
  const client = useQueryClient()
  const activeKey = useConnectionStore((s) => s.activeKey)

  return useMutation({
    mutationFn: () => schema.getSnapshot(activeKey ?? "", database, true),
    onSuccess: (snapshot: Snapshot) => {
      client.setQueryData(queryKeys.snapshot(activeKey, database), snapshot)
    },
  })
}
