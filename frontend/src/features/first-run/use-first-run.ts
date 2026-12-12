import { useCallback, useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  connections,
  schema,
  toAppError,
  type AppError,
  type model,
} from "@/api"
import { useUiStore } from "@/app/ui-store"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnectionStore } from "@/features/connections/store"
import { queryKeys } from "@/shared/lib/query-keys"

export type Phase = "saving" | "activating" | "reading"

// Where the first run is. "failed" at the stage "add" has saved nothing, so the
// form comes back. At "after-save" the connection exists already: going back to
// the form would add it a second time, so the user retries, or opens the app
// and fixes the connection there.
export type Step =
  | { kind: "form" }
  | { kind: "connecting"; phase: Phase; host: string }
  | { kind: "failed"; stage: "add"; error: AppError }
  | {
      kind: "failed"
      stage: "after-save"
      error: AppError
      saved: model.Connection
    }
  | { kind: "ready"; saved: model.Connection; databases: Array<model.Database> }

// The first run: add the connection (Go tests it first), activate it, read its
// databases, and show the result. It shows no toasts: the steps and their errors
// are the page. What it learns goes into the query cache, so that the app opens
// with it and does not load it a second time.
export function useFirstRun() {
  const queryClient = useQueryClient()
  const setView = useUiStore((s) => s.setView)
  const [step, setStep] = useState<Step>({ kind: "form" })
  // Which run is current. A result of an older one (the user went back, or the
  // page is gone) is dropped.
  const run = useRef(0)
  useEffect(
    () => () => {
      run.current += 1
    },
    [],
  )

  const finish = useCallback(
    async (saved: model.Connection, id: number) => {
      try {
        setStep({ kind: "connecting", phase: "activating", host: saved.host })
        await connections.setActive(saved)
        if (run.current !== id) return

        setStep({ kind: "connecting", phase: "reading", host: saved.host })
        const databases = (await schema.listDatabases()) ?? []
        if (run.current !== id) return

        queryClient.setQueryData(
          queryKeys.databases(connectionKey(saved)),
          databases,
        )
        setStep({ kind: "ready", saved, databases })
      } catch (e) {
        if (run.current !== id) return
        setStep({
          kind: "failed",
          stage: "after-save",
          error: toAppError(e),
          saved,
        })
      }
    },
    [queryClient],
  )

  const submit = useCallback(
    async (connection: model.Connection, password: string) => {
      const id = ++run.current
      setStep({ kind: "connecting", phase: "saving", host: connection.host })

      let saved: model.Connection
      try {
        saved = await connections.add(connection, password)
      } catch (e) {
        if (run.current !== id) return
        setStep({ kind: "failed", stage: "add", error: toAppError(e) })
        return
      }
      if (run.current !== id) return

      queryClient.setQueryData<Array<model.Connection> | null>(
        queryKeys.connections,
        (list) => [...(list ?? []), saved],
      )
      await finish(saved, id)
    },
    [finish, queryClient],
  )

  const retry = useCallback(
    (saved: model.Connection) => {
      void finish(saved, ++run.current)
    },
    [finish],
  )

  // Back to the form, with what was typed still in it.
  const back = useCallback(() => {
    run.current += 1
    setStep({ kind: "form" })
  }, [])

  // Opens the app on the new connection. Only a connection that went through
  // every step is marked as activated: for the others, the app activates it
  // itself and shows what goes wrong.
  const open = useCallback(
    (saved: model.Connection, activated: boolean) => {
      const key = connectionKey(saved)
      const connectionsStore = useConnectionStore.getState()
      connectionsStore.select(key)
      if (activated) connectionsStore.markActivated(key)
      setView("app")
    },
    [setView],
  )

  return { step, submit, retry, back, open }
}
