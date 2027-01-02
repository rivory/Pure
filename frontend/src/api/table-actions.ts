import { Cancel, Run, SQL } from "../../wailsjs/go/app/TableActionsAPI"
import type { tableaction } from "../../wailsjs/go/models"
import { call } from "./call"

// An action on a table or view, as the tree shows it. `database` is "" for the
// connection's own. `dependents` is what the user agreed to lose as well (see
// TableActionResult), and makes it CASCADE.
export type TableAction = Omit<tableaction.Spec, "action"> & {
  action: "rename" | "empty" | "drop" | "refresh"
}

// Either it is done, or `dependents` says what stands in the way, and `message`
// what PostgreSQL said.
export type TableActionResult = tableaction.Result

// sql returns the statement that run would send. It rejects with VALIDATION when
// there is none, for a name that cannot be given.
export function sql(spec: TableAction): Promise<string> {
  return call(() => SQL(spec))
}

// run does the action, or nothing of it. A rejection means that nothing was
// changed, unless its message says otherwise. CONFIRM_PRODUCTION asks for
// spec.confirmed.
export function run(
  runId: string,
  spec: TableAction,
): Promise<TableActionResult> {
  return call(() => Run(runId, spec))
}

// cancel stops an action. Once it has ended it rejects with NOT_FOUND, which the
// caller can ignore.
export function cancel(runId: string): Promise<void> {
  return call(() => Cancel(runId))
}
