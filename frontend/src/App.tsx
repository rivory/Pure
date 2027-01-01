import { useAppCommands } from "@/app/commands/app-commands"
import { query } from "@/api"
import { forgetSessions } from "@/features/sql/run-controller"
import { Shell } from "@/app/shell"
import { useTabPersistence } from "@/features/sql/persist-tabs"
import { useInitialView } from "@/app/use-initial-view"
import { useAppMenu } from "@/app/use-app-menu"
import { useShortcuts } from "@/app/use-shortcuts"
import { useUiStore } from "@/app/ui-store"
import {
  useActivateConnection,
  useAutoSelectFirst,
} from "@/features/connections/queries"
import { FirstRun } from "@/features/first-run/first-run"
import { useEffect } from "react"

// The app proper: it starts selecting, activating and registering commands only
// once it is the view, so that the Welcome screen does not drive a connection
// of its own accord.
function AppMain() {
  // The connection list, the selection and the activation live in the
  // connections feature (queries and store).
  useAutoSelectFirst()
  useActivateConnection()
  useAppCommands()
  // The tabs of the last session come back before the window shows any.
  const tabsReady = useTabPersistence()

  return tabsReady ? <Shell /> : <div className="h-svh bg-ps-bg" />
}

export default function App() {
  const view = useUiStore((s) => s.view)
  useInitialView()
  useShortcuts()
  useAppMenu()

  // A reload (in development) forgets the tabs' sessions but leaves their
  // connections open on the server: close them once, as the window loads.
  useEffect(() => {
    forgetSessions()
    query.closeAllSessions().catch((e) => {
      console.error("Could not close the sessions left open", e)
    })
  }, [])

  // Before the list answers the window is only its background: no Welcome
  // flash for a user who has connections.
  if (view === "loading") return <div className="h-svh bg-ps-bg" />
  if (view === "first-run") return <FirstRun />
  return <AppMain />
}
