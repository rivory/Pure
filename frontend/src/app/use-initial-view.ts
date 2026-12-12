import { useEffect } from "react"
import { useUiStore } from "@/app/ui-store"
import { useConnections } from "@/features/connections/queries"

// Decides, once, what the window shows: Welcome when the user has no saved
// connection, the app otherwise. It looks at the first answer only. The first-run
// flow adds a connection and must finish its own steps (connecting, ready)
// before the app opens, so the view must not follow the list from then on.
//
// If the list cannot be read, the app opens (with the error toast): Welcome
// would offer to add a connection that may exist already.
export function useInitialView() {
  const view = useUiStore((s) => s.view)
  const setView = useUiStore((s) => s.setView)
  const { data, isError } = useConnections()

  useEffect(() => {
    if (view !== "loading") return
    if (data) setView(data.length === 0 ? "first-run" : "app")
    else if (isError) setView("app")
  }, [view, data, isError, setView])
}
