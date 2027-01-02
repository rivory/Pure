import { useEffect, useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { connections, toAppError, type Credentials, type model } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { strings } from "@/shared/strings"
import { connectionKey } from "./connection-key"
import { withTrust } from "./ssh-trust"
import { useConnectionStore, useIsConnected, type Missing } from "./store"

// Stands in for the list while it loads, so that callers get a stable value.
export const noConnections: ReadonlyArray<model.Connection> = []

// Go sends null for an empty list.
function normalise(list: Array<model.Connection> | null) {
  return list ?? []
}

export function useConnections() {
  return useQuery({
    queryKey: queryKeys.connections,
    queryFn: () => connections.list(),
    select: normalise,
    meta: { errorTitle: strings.connections.loadFailedTitle },
  })
}

// The selected connection, read from the list by key so that it is always the
// current copy (an edit replaces it in the list).
export function useActiveConnection(): model.Connection | undefined {
  const { data } = useConnections()
  const activeKey = useConnectionStore((s) => s.activeKey)

  if (activeKey === null) return undefined
  return data?.find((c) => connectionKey(c) === activeKey)
}

// Selects the first connection when none is selected, or when the selected one
// is gone from the list.
export function useAutoSelectFirst() {
  const { data } = useConnections()
  const activeKey = useConnectionStore((s) => s.activeKey)
  const select = useConnectionStore((s) => s.select)

  useEffect(() => {
    if (!data || data.length === 0) return
    const stillThere =
      activeKey !== null && data.some((c) => connectionKey(c) === activeKey)
    if (!stillThere) select(connectionKey(data[0]))
  }, [data, activeKey, select])
}

// Tells the backend which connection is active, once for every connection the
// user selects. It returns whether the backend has activated the selected one:
// requests that need an active connection must wait for it.
export function useActivateConnection(): { connected: boolean } {
  const active = useActiveConnection()
  const markActivated = useConnectionStore((s) => s.markActivated)
  const connected = useIsConnected()
  // The key last sent, so that StrictMode's second effect run (and a new copy
  // of the same connection after an edit) does not send it again.
  const requestedKey = useRef<string | null>(null)
  const attempt = useConnectionStore((s) => s.attempt)
  const requestedAttempt = useRef(attempt)
  // The key being activated: trying again waits for the answer.
  const pendingKey = useRef<string | null>(null)

  const requestPassword = useConnectionStore((s) => s.requestPassword)

  const { mutate } = useMutation({
    // A secret the backend does not know is not a failure to report: it is
    // answered with the password prompt, so it must not become a toast.
    mutationFn: async (
      c: model.Connection,
    ): Promise<{ missing: Missing | null }> => {
      try {
        await withTrust(
          () => connections.setActive(c),
          () => requestedKey.current === connectionKey(c),
        )
        return { missing: null }
      } catch (error) {
        const { code } = toAppError(error)
        if (code === "PASSWORD_REQUIRED") return { missing: "password" }
        if (code === "SSH_SECRET_REQUIRED") return { missing: "ssh" }
        throw error
      }
    },
    meta: { errorTitle: strings.connections.setActiveFailedTitle },
    onSettled: (_data, _error, c) => {
      if (pendingKey.current === connectionKey(c)) pendingKey.current = null
    },
    onSuccess: ({ missing }, c) => {
      // An answer for a connection the user has left since is stale.
      const key = connectionKey(c)
      if (requestedKey.current !== key) return
      if (missing) requestPassword(key, missing)
      else markActivated(key)
    },
  })

  useEffect(() => {
    if (!active) return
    const key = connectionKey(active)
    const again = requestedAttempt.current !== attempt
    requestedAttempt.current = attempt
    if (requestedKey.current === key && (!again || pendingKey.current === key))
      return
    requestedKey.current = key
    // The first-run flow has activated it already, before the app opened.
    if (useConnectionStore.getState().activatedKey === key) return
    pendingKey.current = key
    mutate(active)
  }, [active, attempt, mutate])

  return { connected }
}

interface ConnectionInput {
  connection: model.Connection
  // An empty secret on an edit means: keep the stored one.
  creds: Credentials
}

export function useAddConnection() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ connection, creds }: ConnectionInput) =>
      withTrust(() => connections.add(connection, creds)),
    meta: { errorTitle: strings.common.requestFailedTitle },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.connections }),
  })
}

export function useUpdateConnection() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ connection, creds }: ConnectionInput) => {
      await withTrust(() => connections.update(connection, creds))
      // The backend keeps a pool per connection: the active one has to be
      // opened again to use the new settings.
      if (
        useConnectionStore.getState().activeKey === connectionKey(connection)
      ) {
        await withTrust(() => connections.setActive(connection))
      }
    },
    // The edit window shows its errors: one of them belongs to a field.
    meta: { silent: true },
    onSuccess: (_result, { connection }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.connections }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.schema(connectionKey(connection)),
        }),
      ]),
  })
}

export function useDeleteConnection() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (connection: model.Connection) =>
      connections.remove(connectionKey(connection)),
    meta: { errorTitle: strings.connections.deleteFailedTitle },
    onSuccess: (_result, connection) => {
      const key = connectionKey(connection)

      // Out of the list at once: until the list is read again, the
      // auto-selection would pick the deleted connection back.
      queryClient.setQueryData<Array<model.Connection> | null>(
        queryKeys.connections,
        (list) => (list ?? []).filter((c) => connectionKey(c) !== key),
      )
      queryClient.removeQueries({ queryKey: queryKeys.schema(key) })
      if (useConnectionStore.getState().activeKey === key) {
        useConnectionStore.getState().clear()
      }

      return queryClient.invalidateQueries({ queryKey: queryKeys.connections })
    },
  })
}

export function useDuplicateConnection() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (connection: model.Connection) =>
      connections.duplicate(connectionKey(connection)),
    meta: { errorTitle: strings.connections.manage.duplicateFailedTitle },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.connections }),
  })
}

// Checks the settings of a form without saving them. The form shows the result.
export function useTestSettings() {
  return useMutation({
    mutationFn: ({ connection, creds }: ConnectionInput) =>
      withTrust(() => connections.testSettings(connection, creds)),
    meta: { silent: true },
  })
}

// Whoever starts the test shows its result, so there is no toast.
export function useTestConnection() {
  return useMutation({
    mutationFn: (connection: model.Connection) =>
      withTrust(() => connections.test(connectionKey(connection))),
    meta: { silent: true },
  })
}
