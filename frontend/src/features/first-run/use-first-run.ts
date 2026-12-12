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

// What the first run connects to, for the text of its steps.
export interface Target {
  host: string
  username: string
  database: string
}

// The three calls of the first run, in order: add (find the server, sign in and
// save), activate (open the connection) and read (the databases and tables).
export type Phase = "saving" | "activating" | "reading"

// Where the first run is. "failed" at the stage "add" has saved nothing, so the
// form comes back. At "after-save" the connection exists already: going back to
// the form would add it a second time, so the user retries, or opens the app
// and fixes the connection there.
export type Step =
  | { kind: "form" }
  | { kind: "connecting"; phase: Phase; target: Target }
  | { kind: "failed"; stage: "add"; error: AppError; target: Target }
  | {
      kind: "failed"
      stage: "after-save"
      phase: "activating" | "reading"
      error: AppError
      saved: model.Connection
      target: Target
    }
  | { kind: "ready"; saved: model.Connection; databases: Array<model.Database> }

function targetOf(c: model.Connection): Target {
  return {
    host: c.host,
    username: c.username,
    database: c.database || "postgres",
  }
}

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
      const target = targetOf(saved)
      let phase: "activating" | "reading" = "activating"
      try {
        setStep({ kind: "connecting", phase, target })
        await connections.setActive(saved)
        if (run.current !== id) return

        phase = "reading"
        setStep({ kind: "connecting", phase, target })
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
          phase,
          error: toAppError(e),
          saved,
          target,
        })
      }
    },
    [queryClient],
  )

  const submit = useCallback(
    async (connection: model.Connection, password: string) => {
      const id = ++run.current
      const target = targetOf(connection)
      setStep({ kind: "connecting", phase: "saving", target })

      let saved: model.Connection
      try {
        saved = await connections.add(connection, password)
      } catch (e) {
        if (run.current !== id) return
        setStep({ kind: "failed", stage: "add", error: toAppError(e), target })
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
