import { useEffect, useState } from "react"
import { tabs as api, type SavedTab } from "@/api"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnections } from "@/features/connections/queries"
import { strings } from "@/shared/strings"
import { toastError } from "@/shared/toast"
import { useSessionStore } from "./session-store"
import { useTabsStore, type QueryTab } from "./tabs-store"

// Keeps the query tabs, and so the SQL not saved anywhere else, from one run of
// the application to the next.

const SAVE_EVERY_MS = 400

function snapshot(): SavedTab[] {
  const { tabs, activeTabId } = useTabsStore.getState()
  const { runs } = useSessionStore.getState()

  return tabs
    .filter((t) => t.kind === "query")
    .map((t) => ({
      id: t.id,
      title: t.title,
      database: t.database,
      connectionId: t.connectionId ?? "",
      queryText: t.queryText,
      txOpen: (runs[t.id]?.txStatus ?? "idle") !== "idle",
      active: t.id === activeTabId,
      savedId: t.savedId ?? 0,
    }))
}

// Puts the saved tabs in place of the empty one the window starts with. A tab
// whose connection was deleted keeps its SQL and loses the connection.
function restore(saved: SavedTab[], known: string[] | null) {
  if (saved.length === 0) return

  const tabs = saved.map((t): QueryTab => {
    const gone = !!t.connectionId && !!known && !known.includes(t.connectionId)

    return {
      kind: "query",
      id: t.id,
      title: t.title,
      queryText: t.queryText,
      database: gone ? "" : t.database,
      ...(t.connectionId && !gone ? { connectionId: t.connectionId } : {}),
      ...(gone ? { connectionGone: true } : {}),
      // A saved query belongs to the connection that is gone.
      ...(t.savedId && !gone ? { savedId: t.savedId } : {}),
    }
  })
  const worthSaying =
    saved.length > 1 || saved.some((t) => t.queryText.trim() !== "")

  useTabsStore.setState({
    tabs,
    activeTabId: (saved.find((t) => t.active) ?? saved[0]).id,
    restored: worthSaying
      ? { count: saved.length, txOpen: saved.some((t) => t.txOpen) }
      : null,
  })
}

// Saves the tabs when they change, at most once per interval, one save after the
// other. It returns how to stop, which saves what is left.
function startSaving(): () => void {
  let last = JSON.stringify(snapshot())
  let timer: ReturnType<typeof setTimeout> | undefined
  let saving = Promise.resolve()
  let warned = false

  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    const list = snapshot()
    const json = JSON.stringify(list)
    if (json === last) return
    last = json
    saving = saving
      .then(() => api.saveTabs(list))
      .catch((e) => {
        last = "" // so that the next change saves again
        if (!warned) toastError(e, strings.sql.tabsNotSaved)
        warned = true
      })
  }
  // Not put off by further changes: someone typing without a pause is saved too.
  const changed = () => {
    timer ??= setTimeout(flush, SAVE_EVERY_MS)
  }

  const stopTabs = useTabsStore.subscribe(changed)
  const stopRuns = useSessionStore.subscribe(changed)
  window.addEventListener("pagehide", flush)

  return () => {
    stopTabs()
    stopRuns()
    window.removeEventListener("pagehide", flush)
    flush()
  }
}

// Restores the saved tabs, then keeps them saved. It is false until the tabs are
// there, so that no editor shows, or saves over them, before. If they cannot be
// read they are not written either: that would replace them.
export function useTabPersistence(): boolean {
  const { data: connections, isError } = useConnections()
  // Read once, when the list first answers.
  const [known, setKnown] = useState<string[] | null | undefined>(undefined)
  if (known === undefined && (connections || isError)) {
    setKnown(connections?.map(connectionKey) ?? null)
  }
  const [state, setState] = useState<"loading" | "saving" | "not-saving">(
    "loading",
  )

  useEffect(() => {
    if (known === undefined) return
    let live = true
    api
      .loadTabs()
      .then((saved) => {
        if (!live) return
        restore(saved, known)
        setState("saving")
      })
      .catch((e) => {
        if (!live) return
        toastError(e, strings.sql.tabsNotRestored)
        setState("not-saving")
      })

    return () => {
      live = false
    }
  }, [known])

  useEffect(() => (state === "saving" ? startSaving() : undefined), [state])

  return state !== "loading"
}
