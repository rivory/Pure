import { clipboard, type Plan, type PlanNode } from "@/api"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { toastFailure, toastSuccess } from "@/shared/toast"
import { Button } from "@/shared/ui/button"
import type { TabPlan } from "../session-store"
import { ErrorCard, type GoToError } from "./error-card"
import { ResultTabs } from "./result-tabs"

const text = strings.sql.plan

const count = (n: number) => Math.round(n).toLocaleString()

// Milliseconds, with the decimals a short time needs.
export function planMs(ms: number): string {
  if (ms >= 10) return count(ms)
  return ms.toFixed(ms > 0 && ms < 0.1 ? 2 : 1)
}

// How far a step is moved to the right.
const indent = (node: PlanNode) => ({ paddingLeft: node.depth * 16 })

// What is worth knowing about a step that ran, besides its numbers.
export function stepNote(node: PlanNode): string {
  if (node.loops === 0) return text.never
  return [
    node.sortMethod && text.sortedBy(node.sortMethod, node.sortKey ?? ""),
    node.removed > 0 && text.removed(count(node.removed)),
    node.loops > 1 && text.loops(count(node.loops)),
  ]
    .filter(Boolean)
    .join(", ")
}

// The tables a plan reads whole to keep a part of the rows.
function readWhole(nodes: PlanNode[]): string[] {
  const names = nodes
    .filter((n) => n.filter && n.relation && /\bSeq Scan\b/.test(n.title))
    .map((n) => n.relation ?? "")
  return [...new Set(names)]
}

// The plan of a statement: the server's estimate, or what a run of it measured.
export function PlanView({
  plan,
  hasRows,
  txOpen,
  goToError,
  onShow,
  onAnalyze,
}: {
  plan: TabPlan
  // The tab ran something, whose result the Rows tab shows.
  hasRows: boolean
  txOpen: boolean
  goToError?: GoToError
  onShow: (shown: TabPlan["shown"]) => void
  // Runs the statement of the plan to measure it.
  onAnalyze: () => void
}) {
  const measured = plan.shown === "measured"
  const shown = plan.error ? null : measured ? plan.measured : plan.estimate

  return (
    <>
      <div className="flex flex-none flex-wrap items-center gap-2 border-b border-ps-line px-4 py-2">
        {hasRows && (
          <ResultTabs
            tabs={[
              {
                label: strings.sql.tabRows,
                on: false,
                onSelect: () => onShow("rows"),
              },
              {
                label: text.tab,
                on: true,
                onSelect: () => undefined,
              },
            ]}
          />
        )}
        <span role="status" className="text-xs text-ps-muted">
          {shown && (measured ? text.measured : text.estimated)}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {shown && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void copyJson(shown)}
            >
              {text.copyJson}
            </Button>
          )}
          {(measured ? plan.estimate : shown) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={measured ? () => onShow("estimate") : onAnalyze}
            >
              {measured ? text.back : text.analyze}
            </Button>
          )}
        </div>
      </div>
      {plan.error ? (
        <PlanError
          plan={plan}
          error={plan.error}
          txOpen={txOpen}
          goToError={goToError}
          onAnalyze={measured ? onAnalyze : undefined}
        />
      ) : shown?.nodes.length === 0 ? (
        <p className="p-4 text-ps-text2">{text.none}</p>
      ) : shown && measured ? (
        <Measured plan={shown} />
      ) : (
        shown && <Estimate plan={shown} />
      )}
    </>
  )
}

async function copyJson(plan: Plan) {
  try {
    await clipboard.setText(plan.json)
    toastSuccess(text.copiedJson)
  } catch {
    toastFailure(text.copyFailed)
  }
}

function PlanError({
  plan,
  error,
  txOpen,
  goToError,
  onAnalyze,
}: {
  plan: TabPlan
  error: NonNullable<TabPlan["error"]>
  txOpen: boolean
  goToError?: GoToError
  // Set when it was the ANALYZE that ended this way.
  onAnalyze?: () => void
}) {
  if (error.code === "CANCELLED") {
    return (
      <div
        role="status"
        className="fr-in m-4 flex flex-col gap-2 rounded-lg border border-ps-line p-4"
      >
        <span className="font-medium">{text.cancelled}</span>
        <span className="text-ps-text2">{text.cancelledBody(txOpen)}</span>
        {onAnalyze && (
          <span className="flex gap-2">
            <Button type="button" onClick={onAnalyze}>
              {text.again}
            </Button>
          </span>
        )}
      </div>
    )
  }
  // Refused before it reached the server: there is no line to go to.
  if (!error.sqlState) {
    return (
      <div
        role="alert"
        className="fr-in m-4 flex flex-col gap-2 rounded-lg border border-ps-err p-4"
      >
        <span className="font-medium text-ps-err">{text.failed}</span>
        <span className="text-ps-text2">{error.message}</span>
      </div>
    )
  }
  return (
    <ErrorCard
      error={error}
      sql={plan.sql}
      before={plan.before}
      goTo={goToError}
    />
  )
}

function Estimate({ plan }: { plan: Plan }) {
  return (
    <div className="flex flex-col gap-3 p-4">
      <ol
        data-native-menu
        aria-label={text.steps}
        className="flex flex-col gap-1 font-mono text-sm"
      >
        {plan.nodes.map((node, i) => (
          <li key={i} className="flex items-baseline gap-4">
            <span className="min-w-0 flex-1 break-words" style={indent(node)}>
              <span className="sr-only">{text.level(node.depth + 1)}</span>
              {node.title}
              {node.sortKey && (
                <span className="text-ps-text2">
                  {" "}
                  {text.sortKey(node.sortKey)}
                </span>
              )}
              {node.filter && (
                <span className="block pl-4 text-ps-text2">
                  {text.filter(node.filter)}
                </span>
              )}
            </span>
            <span className="flex-none text-xs tabular-nums text-ps-muted">
              {text.cost(
                node.cost.toLocaleString(undefined, {
                  maximumFractionDigits: 2,
                }),
                count(node.planRows),
              )}
            </span>
          </li>
        ))}
      </ol>
      {readWhole(plan.nodes).map((table) => (
        <p key={table}>{text.readsAll(table)}</p>
      ))}
    </div>
  )
}

const HEADS = [
  { name: text.stepColumn, sub: text.stepSub },
  { name: text.rowsColumn, sub: text.rowsSub, right: true },
  { name: text.timeColumn, sub: text.timeSub, right: true },
  { name: text.shareColumn, sub: text.shareSub, className: "w-40" },
]

function Measured({ plan }: { plan: Plan }) {
  // The whole time, so that the steps do not add up to it when triggers ran.
  const share = (node: PlanNode) =>
    plan.executionMs > 0
      ? Math.min(Math.round((node.totalMs / plan.executionMs) * 100), 100)
      : 0

  return (
    <>
      <table
        data-native-menu
        aria-label={text.steps}
        className="w-full border-separate border-spacing-0 text-xs tabular-nums"
      >
        <thead>
          <tr>
            {HEADS.map(({ name, sub, right, className }) => (
              <th
                key={name}
                scope="col"
                className={cn(
                  "sticky top-0 h-10 border-b border-ps-line bg-ps-card px-3 text-left text-sm font-normal",
                  right && "text-right",
                  className,
                )}
              >
                {name}
                <span className="block text-xs text-ps-muted">{sub}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {plan.nodes.map((node, i) => {
            const note = stepNote(node)
            const ran = node.loops > 0
            const cell = "h-7 border-b border-ps-line px-3 py-1"
            return (
              <tr key={i}>
                <td className={cell}>
                  <div style={indent(node)}>
                    <span className="sr-only">
                      {text.level(node.depth + 1)}
                    </span>
                    <span className="break-words font-mono">{node.title}</span>
                    {node.slowest && (
                      <span className="sr-only">, {text.slowest}</span>
                    )}
                    {note && (
                      <span className="block text-ps-muted">{note}</span>
                    )}
                  </div>
                </td>
                <td
                  className={cn(cell, "whitespace-nowrap text-right font-mono")}
                >
                  {!ran
                    ? ""
                    : node.removed > 0
                      ? text.readThenKept(
                          count(node.rows + node.removed),
                          count(node.rows),
                        )
                      : count(node.rows)}
                </td>
                <td className={cn(cell, "text-right font-mono")}>
                  {ran && planMs(node.totalMs)}
                </td>
                <td className={cell} title={`${share(node)}%`}>
                  <span className="sr-only">{share(node)}%</span>
                  <span
                    aria-hidden="true"
                    className="block h-2 overflow-hidden rounded bg-ps-line"
                  >
                    <span
                      className={cn(
                        "block h-full rounded",
                        node.slowest ? "bg-ps-warn" : "bg-ps-muted",
                      )}
                      style={{ width: `${share(node)}%` }}
                    />
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="px-4 py-3 text-xs text-ps-muted">
        {[
          text.footer(planMs(plan.planningMs), planMs(plan.executionMs)),
          plan.triggerMs > 0 && text.triggers(planMs(plan.triggerMs)),
          plan.nodes.some((n) => n.slowest) && text.slowestMarked,
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
    </>
  )
}
