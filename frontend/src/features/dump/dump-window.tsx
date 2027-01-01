import { useMemo } from "react"
import { DatabaseBackup } from "lucide-react"
import { useRegisterCommands } from "@/app/commands/use-register-commands"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnections } from "@/features/connections/queries"
import { activeTarget } from "@/features/relations/store"
import { strings } from "@/shared/strings"
import { Dialog } from "@/shared/ui/dialog"
import { WindowContent } from "@/shared/ui/window"
import { DumpForm } from "./dump-form"
import { DumpJobView } from "./dump-job"
import { closeDump, openDump, useDumpStore } from "./dump-store"

const text = strings.dump

// Dumps the database of the tab on screen to a file. It has no trigger: the
// command opens it, from the palette or the menu bar.
export function DumpWindow() {
  const { open, target, job } = useDumpStore()
  const { data: connections } = useConnections()
  const connection = connections?.find(
    (c) => connectionKey(c) === target?.connectionId,
  )
  const name = target?.database || connection?.database || "postgres"

  useRegisterCommands(
    useMemo(
      () => [
        {
          id: "database.dump",
          group: "connections" as const,
          title: strings.commands.dumpDatabase.title,
          keywords: strings.commands.dumpDatabase.keywords,
          icon: DatabaseBackup,
          enabled: () =>
            activeTarget() !== null || useDumpStore.getState().job !== null,
          run: () => openDump(activeTarget()),
        },
      ],
      [],
    ),
  )

  return (
    <Dialog open={open} onOpenChange={(next) => !next && closeDump()}>
      <WindowContent
        title={
          !job
            ? text.title(name)
            : {
                running: text.runningTitle(job.name),
                done: text.doneTitle(job.name),
                failed: text.failedTitle,
                cancelled: text.cancelledTitle,
              }[job.status]
        }
        description={text.description}
        closable={false}
        className="sm:max-w-[600px]"
      >
        {job ? (
          <DumpJobView job={job} />
        ) : (
          target && (
            <DumpForm
              target={target}
              name={name}
              connection={connection?.name ?? ""}
            />
          )
        )}
      </WindowContent>
    </Dialog>
  )
}
