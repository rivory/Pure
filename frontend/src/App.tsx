import { Shell } from "@/app/shell"
import { TitleBar } from "@/app/title-bar"
import { useShortcuts } from "@/app/use-shortcuts"
import {
  useActivateConnection,
  useAutoSelectFirst,
} from "@/features/connections/queries"

export default function App() {
  // The connection list, the selection and the activation live in the
  // connections feature (queries and store).
  useAutoSelectFirst()
  useActivateConnection()
  useShortcuts()

  return (
    <div>
      <TitleBar />
      <Shell />
    </div>
  )
}
