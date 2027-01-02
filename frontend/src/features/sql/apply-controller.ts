import { query, toAppError } from "@/api"
import { strings } from "@/shared/strings"
import { toastFailure, toastSuccess } from "@/shared/toast"
import {
  changesOf,
  useStagedStore,
  type Reviewing,
} from "./results/staged-store"
import { cancelTab, loseSession, refreshTab } from "./run-controller"
import { useSessionStore } from "./session-store"
import { useTabsStore } from "./tabs-store"

// Reviews the changes staged on a result and applies them. What is applied is
// what was reviewed: the review keeps its own list.

const text = strings.editing

const patchReview = (p: Partial<Reviewing>) =>
  useStagedStore.setState(({ reviewing }) => ({
    reviewing: reviewing && { ...reviewing, ...p },
  }))

export const closeReview = () => useStagedStore.setState({ reviewing: null })

function databaseOf(tabId: string): string {
  const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId)
  return tab?.kind === "query" ? tab.database : ""
}

// Whether changes are being checked. That can ask the server, so a second
// press of the key must not ask again.
let opening = false

export async function openReview(tabId: string, setId: string): Promise<void> {
  const run = useSessionStore.getState().runs[tabId]
  if (!run?.sessionId || run.phase === "running" || run.txAction) return
  const rows = useStagedStore.getState().sets[setId]?.rows
  if (!rows || useStagedStore.getState().reviewing || opening) return

  const changes = changesOf(setId)
  opening = true
  try {
    const review = await query.preview(run.sessionId, changes)
    opening = false
    // Something else was staged meanwhile: that must be read too.
    if (useStagedStore.getState().sets[setId]?.rows !== rows) {
      return openReview(tabId, setId)
    }
    useStagedStore.setState({
      reviewing: {
        tabId,
        setId,
        changes,
        review,
        applying: false,
        failed: null,
        confirm: null,
      },
    })
  } catch (e) {
    opening = false
    toastFailure(text.reviewFailed, toAppError(e).message)
  }
}

// The answers of the backend that already say that nothing was written.
const SAYS_SO = ["CONFLICT", "BUSY", "CANCELLED"]

// The refusals after which the session and the changes are as they were.
const REFUSED = ["VALIDATION", "BUSY", "NOT_FOUND", "CONFLICT", "CANCELLED"]

export async function applyReviewed(confirmed = false): Promise<void> {
  const { reviewing } = useStagedStore.getState()
  if (!reviewing || reviewing.applying) return
  const { tabId, setId, changes, review } = reviewing
  const { runs, patch } = useSessionStore.getState()
  const sessionId = runs[tabId]?.sessionId
  if (!sessionId) return

  const runId = query.newRunId()
  // So that cancelTab stops it.
  patch(tabId, { runId })
  patchReview({ applying: true, failed: null, confirm: null })
  try {
    const result = await query.apply(sessionId, runId, changes, confirmed)
    patch(tabId, { runId: null })
    if (!result.applied) {
      const {
        index = -1,
        code = "",
        message = "",
        detail,
      } = result.failed ?? {}
      patchReview({
        applying: false,
        failed: {
          index,
          // PostgreSQL ends its messages without a full stop.
          message: SAYS_SO.includes(code)
            ? message
            : `${message.replace(/[^.!?]$/, "$&.")} ${text.nothingWritten}`.trim(),
          detail,
        },
      })
      return
    }
    closeReview()
    useStagedStore.getState().discard(setId)
    toastSuccess(
      text.applied(
        {
          added: result.inserted,
          updated: result.updated,
          deleted: result.deleted,
        },
        review.tables.map((t) => t.table).join(", "),
      ),
    )
    await refreshTab(tabId, databaseOf(tabId), result.added)
  } catch (e) {
    const error = toAppError(e)
    patch(tabId, { runId: null })
    if (error.code === "CONFIRM_PRODUCTION") {
      patchReview({ applying: false, confirm: error.detail ?? review.sql })
    } else if (REFUSED.includes(error.code)) {
      patchReview({
        applying: false,
        failed: { index: -1, message: error.message },
      })
    } else {
      // The banner shows the message, which says whether anything can have been
      // saved.
      loseSession(tabId, error, databaseOf(tabId))
    }
  }
}

export const cancelApply = (tabId: string) => void cancelTab(tabId)
