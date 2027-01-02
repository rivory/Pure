import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query"
import { useEffect } from "react"
import { history, type PastRun } from "@/api"
import { queryKeys } from "@/shared/lib/query-keys"
import { strings } from "@/shared/strings"
import { useSessionStore } from "./session-store"
import { useTabsStore } from "./tabs-store"

const text = strings.sql.history

// The last runs on a connection whose SQL holds a text, for the palette.
export function useLastRuns(
  connection: string | null,
  needle: string,
  wanted: boolean,
) {
  return useQuery({
    queryKey: queryKeys.history(connection, needle),
    queryFn: () => history.search(connection ?? "", needle),
    enabled: wanted && connection !== null,
    // Read anew every time the palette opens.
    gcTime: 0,
    placeholderData: keepPreviousData,
    meta: { silent: true },
  })
}

// All the runs, a page at a time, for the sidebar. They are read anew after
// every run.
export function useAllRuns(connection: string, needle: string) {
  const list = useInfiniteQuery({
    queryKey: queryKeys.allHistory(connection, needle),
    queryFn: ({ pageParam }) => history.search(connection, needle, pageParam),
    initialPageParam: 0,
    // An empty page is the end: how long a page is, is for Go to say.
    getNextPageParam: (page) => page.at(-1)?.id,
    gcTime: 0,
    placeholderData: keepPreviousData,
    meta: { silent: true },
  })

  const { refetch } = list
  useEffect(
    () =>
      useSessionStore.subscribe(({ runs }, before) => {
        // A run, or the changes applied to a result, came to its end.
        const ended = Object.entries(before.runs).some(
          ([id, run]) => run.runId && runs[id]?.runId !== run.runId,
        )
        if (ended) void refetch()
      }),
    [refetch],
  )

  return list
}

// Opens a past run beside what is being typed, and does not run it.
export function openRun(entry: PastRun) {
  useTabsStore.getState().openTab({
    connectionId: entry.connectionId,
    database: entry.database,
    queryText: entry.sql,
  })
}

// The SQL on one line, as much of it as a row can show.
export const oneLine = (sql: string) =>
  sql.slice(0, 500).replace(/\s+/g, " ").trim()

// When it ran, and how it went. `yesterday` says that word for the day before,
// where there is room.
export function runNote(entry: PastRun, yesterday = false): string {
  const date = new Date(entry.startedAt)
  const time = date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  })
  const day = new Date()
  const today = day.toDateString()
  day.setDate(day.getDate() - 1)
  const when =
    date.toDateString() === today
      ? text.today(time)
      : yesterday && date.toDateString() === day.toDateString()
        ? text.yesterday(time)
        : `${date.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`
  return `${when}, ${entry.error ? text.failed : text.rows(entry.rows)}`
}
