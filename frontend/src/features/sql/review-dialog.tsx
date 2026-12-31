import { useRef } from "react"
import type { Review } from "@/api"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnections } from "@/features/connections/queries"
import { copy } from "@/shared/lib/copy"
import { isMac } from "@/shared/lib/platform"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Kbd } from "@/shared/ui/kbd"
import { applyReviewed, cancelApply, closeReview } from "./apply-controller"
import { GuardDialog } from "./guard-dialog"
import { countRows, useStagedStore } from "./results/staged-store"
import { useSessionStore } from "./session-store"

const text = strings.editing

// More SQL than this is not laid out; Copy SQL has all of it.
const SQL_SHOWN = 20_000

type ReviewChange = Review["changes"][number]

function Value({ value, after }: { value?: string | null; after?: boolean }) {
  const none = value === null || value === undefined
  return (
    <td
      title={value ?? undefined}
      className={cn(
        "max-w-48 truncate border-b border-ps-line px-3 py-1.5",
        after ? "text-ps-warn" : "text-ps-text2",
      )}
    >
      {none ? "NULL" : value === "" ? "''" : value}
    </td>
  )
}

// One line for each cell changed, and one for a deleted row.
function ChangeRows({
  change,
  failed,
}: {
  change: ReviewChange
  failed: boolean
}) {
  const key = change.key.map((k) => k.before ?? "NULL").join(", ")
  const head = (
    <th
      scope="row"
      title={key}
      className="max-w-40 truncate border-b border-ps-line px-3 py-1.5 text-left font-normal"
    >
      {key}
    </th>
  )
  const row = failed ? "bg-ps-err/15" : undefined
  if (change.kind === "delete") {
    const cells = change.cells
      .map((c) => `${c.column}: ${c.before ?? "NULL"}`)
      .join(", ")
    return (
      <tr className={row} data-failed={failed || undefined}>
        {head}
        <td className="border-b border-ps-line px-3 py-1.5 text-ps-muted">
          {text.wholeRow}
        </td>
        <Value value={cells} />
        <td className="border-b border-ps-line px-3 py-1.5 text-ps-err">
          {text.deleted}
        </td>
      </tr>
    )
  }
  return change.cells.map((cell) => (
    <tr key={cell.column} className={row} data-failed={failed || undefined}>
      {head}
      <td className="border-b border-ps-line px-3 py-1.5">{cell.column}</td>
      <Value value={cell.before} />
      <Value value={cell.after} after />
    </tr>
  ))
}

// More tables than this are counted, so that the warning stays on screen.
const LINKED_SHOWN = 12

// What the deletes do to other tables, through foreign keys.
function LinkedWarning({ review }: { review: Review }) {
  const linked = review.linked ?? []
  if (!linked.length && !review.linkedUnknown) return null
  const lines = [
    { action: "delete", label: text.linkedDelete },
    { action: "clear", label: text.linkedClear },
  ].map((l) => ({ ...l, of: linked.filter((t) => t.action === l.action) }))
  return (
    <div className="mt-3 space-y-1 break-words rounded-md border border-ps-line bg-ps-raise px-3 py-2 text-left text-ps-warn">
      {review.linkedUnknown && <p>{text.linkedUnknown}</p>}
      {lines.map(({ action, label, of }) => {
        if (!of.length) return null
        const names = of
          .slice(0, LINKED_SHOWN)
          .map((t) =>
            t.rows === undefined
              ? t.table
              : `${t.table} (${text.linkedRows(t.rows, !!t.more)})`,
          )
          .join(", ")
        const rest = of.length - LINKED_SHOWN
        return (
          <p key={action}>
            {label} {names}
            {rest > 0 && ` ${text.linkedMore(rest)}`}.
          </p>
        )
      })}
    </div>
  )
}

// Shows what the staged changes do before they are written. The focus starts on
// Keep editing, so a reflex Enter writes nothing. Production is asked about once
// more, with the question a script gets.
export function ReviewDialog({ tabId }: { tabId: string }) {
  const reviewing = useStagedStore((s) =>
    s.reviewing?.tabId === tabId ? s.reviewing : null,
  )
  const rows = useStagedStore((s) =>
    reviewing ? s.sets[reviewing.setId]?.rows : undefined,
  )
  const key = useSessionStore((s) => s.runs[tabId]?.connectionKey)
  const { data: connections } = useConnections()
  const keep = useRef<HTMLButtonElement>(null)

  const count = countRows(rows)
  const review = reviewing?.review
  const applying = reviewing?.applying ?? false
  const name = connections?.find((c) => connectionKey(c) === key)?.name ?? ""
  const tables = review?.tables.map((t) => t.table).join(", ") ?? ""
  const keyNames = review?.changes[0]?.key.map((k) => k.column).join(", ")

  // While it is applied, leaving asks the server to stop. The answer closes it.
  const leave = () => (applying ? cancelApply(tabId) : closeReview())

  return (
    <>
      <Dialog
        open={!!reviewing && reviewing.confirm === null}
        onOpenChange={(open) => {
          if (!open) leave()
        }}
      >
        <DialogContent
          className="max-h-[calc(100svh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-[640px]"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            keep.current?.focus()
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.repeat)
              return
            e.preventDefault()
            e.stopPropagation()
            void applyReviewed()
          }}
        >
          <DialogHeader>
            <DialogTitle>{text.reviewTitle(count, tables)}</DialogTitle>
            {/* In the description, so that it is read out as the dialog opens. */}
            <DialogDescription asChild>
              <div>
                <p>{text.reviewWhere(name)}</p>
                {review && <LinkedWarning review={review} />}
              </div>
            </DialogDescription>
          </DialogHeader>
          {review && (
            <div className="flex min-h-0 min-w-0 flex-col gap-3">
              <div className="flex min-h-0 flex-col gap-3 overflow-y-auto *:flex-none">
                <div className="max-h-60 overflow-auto rounded-lg border border-ps-line">
                  <table className="w-full border-separate border-spacing-0 font-mono text-xs">
                    <thead className="sticky top-0 bg-ps-card font-sans">
                      <tr>
                        {[
                          keyNames,
                          text.columnHead,
                          text.beforeHead,
                          text.afterHead,
                        ].map((head, i) => (
                          <th
                            key={i}
                            scope="col"
                            className="border-b border-ps-line px-3 py-1.5 text-left font-normal text-ps-muted"
                          >
                            {head}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {review.changes.map((change) => (
                        <ChangeRows
                          key={change.index}
                          change={change}
                          failed={reviewing?.failed?.index === change.index}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
                <ul className="text-sm">
                  {review.tables.map((t) => (
                    <li key={t.table}>
                      {text.counts(t.table, t.updates, t.deletes)}
                    </li>
                  ))}
                </ul>
                <pre
                  data-native-menu
                  className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-ps-line bg-ps-bg px-4 py-3 font-mono text-xs"
                >
                  {review.sql.length > SQL_SHOWN
                    ? `${review.sql.slice(0, SQL_SHOWN)}…`
                    : review.sql}
                </pre>
              </div>
              <p className="text-xs text-ps-muted">
                {text.reviewHint} <strong>{text.noUndo}</strong>
              </p>
              {reviewing?.failed && (
                <p role="alert" className="text-sm text-ps-err">
                  {reviewing.failed.message}
                </p>
              )}
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              className="sm:mr-auto"
              onClick={() => review && void copy(review.sql, text.copiedSql)}
            >
              {text.copySql}
            </Button>
            <Button ref={keep} type="button" variant="ghost" onClick={leave}>
              {applying ? text.cancelApply : text.keepEditing}
            </Button>
            <Button
              type="button"
              disabled={applying}
              className="bg-ps-warn text-ps-onwarn hover:bg-ps-warn/90"
              onClick={() => void applyReviewed()}
            >
              {applying ? text.applying : text.apply(count)}
              <Kbd className="border-current text-current">
                {isMac ? text.applyKeyMac : text.applyKeyOther}
              </Kbd>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <GuardDialog
        detail={reviewing?.confirm ?? null}
        production
        analyze={false}
        onCancel={() =>
          useStagedStore.setState(({ reviewing: now }) => ({
            reviewing: now && { ...now, confirm: null },
          }))
        }
        onRun={() => void applyReviewed(true)}
      />
    </>
  )
}
