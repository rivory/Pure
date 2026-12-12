import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { schema, toAppError, type model } from "@/api"
import {
  useConnectionStore,
  useIsConnected,
} from "@/features/connections/store"
import { queryKeys } from "@/shared/lib/query-keys"
import { strings } from "@/shared/strings"
import { toastFailure, toastInfo, toastSuccess } from "@/shared/toast"

// Loads the databases of the active connection behind one toast: the loading
// toast is replaced by the result instead of stacking under it.
async function loadDatabases(): Promise<Array<model.Database>> {
  const loadingId = toastInfo(
    strings.schema.loadingTitle,
    strings.schema.loadingDescription,
  )

  try {
    const result = await schema.listDatabases()

    toastSuccess(
      strings.schema.loadedTitle,
      result
        ? strings.schema.loadedDescription(result.length)
        : strings.schema.noneFound,
      loadingId,
    )
    return result ?? []
  } catch (e) {
    toastFailure(
      strings.schema.loadErrorTitle,
      toAppError(e).message,
      loadingId,
    )
    throw e
  }
}

// The databases of the active connection. It waits until the backend has
// activated that connection (after a restart, the saved connections are loaded
// and activated first), and reloads when the connection changes. The list of
// the previous connection stays on screen until the new one arrives.
export function useDatabases() {
  const activeKey = useConnectionStore((s) => s.activeKey)
  const connected = useIsConnected()

  return useQuery({
    queryKey: queryKeys.databases(activeKey),
    queryFn: loadDatabases,
    enabled: connected,
    // The first-run flow reads the list before the app opens: it is not read
    // again, with its loading toast, the moment the shell mounts. An edit still
    // invalidates it.
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    // loadDatabases shows its own toasts, so the global handler stays quiet.
    meta: { silent: true },
  })
}
