import { Pencil, Trash2, type LucideIcon } from "lucide-react"
import { useState } from "react"
import type { SavedQuery } from "@/api"
import { ago } from "@/shared/lib/ago"
import { isMac } from "@/shared/lib/platform"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import { RenameForm } from "../rename-form"
import { deleteSaved } from "../save-query"
import { openSaved, useSaved } from "../saved-list"
import { useTabsStore } from "../tabs-store"
import { ListPanel, RowButton, useRowFocus } from "./list-panel"

const text = strings.sql.saved

// The saved queries of a connection, by name. They are renamed and deleted in
// their row.
export function SavedPanel({
  connection,
  search,
  onSearch,
}: {
  connection: string
  search: string
  onSearch: (search: string) => void
}) {
  const needle = search.trim()
  const { data, isError } = useSaved(connection, needle)
  const queries = data ?? []
  // The one in the tab on screen.
  const openId = useTabsStore((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId)
    return tab?.kind === "query" ? tab.savedId : undefined
  })
  const { listRef, current, setLast, focusRow } = useRowFocus(
    queries.map((q) => q.id),
    openId,
  )
  // The row that is a form, or a question, for now.
  const [changing, setChanging] = useState<{
    id: number
    how: "rename" | "delete"
  } | null>(null)

  const done = (id: number) => {
    setChanging(null)
    focusRow(id)
  }

  function remove(query: SavedQuery) {
    const at = queries.indexOf(query)
    const next = queries[at + 1] ?? queries[at - 1]
    setChanging(null)
    if (next) focusRow(next.id)
    void deleteSaved(query)
  }

  return (
    <ListPanel
      search={search}
      onSearch={onSearch}
      searchLabel={text.search}
      listLabel={text.list}
      hint={text.hint}
      listRef={listRef}
      message={
        isError
          ? { text: text.loadFailed, failed: true }
          : data?.length === 0
            ? {
                text: needle
                  ? text.noMatch
                  : text.empty(isMac ? "⌘S" : "Ctrl S"),
              }
            : null
      }
    >
      {queries.map((query) => {
        const how = changing?.id === query.id ? changing.how : null
        if (how === "rename") {
          return (
            <li key={query.id}>
              <RenameForm stacked entry={query} onDone={() => done(query.id)} />
            </li>
          )
        }
        if (how === "delete") {
          return (
            <li key={query.id}>
              <DeleteQuestion
                name={query.name}
                onDelete={() => remove(query)}
                onKeep={() => done(query.id)}
              />
            </li>
          )
        }
        const reachable = query.id === current
        const change = (to: "rename" | "delete") => {
          // A click does not focus a button in every webview.
          setLast(query.id)
          setChanging({ id: query.id, how: to })
        }
        return (
          <li
            key={query.id}
            className="group/row flex items-center gap-1"
            onFocus={() => setLast(query.id)}
            onKeyDown={(e) => {
              if (e.key !== "F2") return
              e.preventDefault()
              change("rename")
            }}
          >
            <RowButton
              id={query.id}
              title={query.name}
              tabIndex={reachable ? 0 : -1}
              aria-current={query.id === openId || undefined}
              className={cn("flex-1", query.id === openId && "bg-ps-raise")}
              onOpen={() => openSaved(query)}
            >
              <span className="w-full truncate">{query.name}</span>
              <span className="w-full truncate text-xs text-ps-muted">
                {text.savedAgo(ago(query.savedAt))}
              </span>
            </RowButton>
            <IconButton
              icon={Pencil}
              label={text.renameLabel(query.name)}
              title={text.rename}
              reachable={reachable}
              shown={query.id === openId}
              onPress={() => change("rename")}
            />
            <IconButton
              icon={Trash2}
              label={text.deleteLabel(query.name)}
              title={text.delete}
              reachable={reachable}
              shown={query.id === openId}
              onPress={() => change("delete")}
            />
          </li>
        )
      })}
    </ListPanel>
  )
}

// Beside a row, seen when the pointer or the focus is on the row. The open one
// always shows its own.
function IconButton({
  icon: Icon,
  label,
  title,
  reachable,
  shown,
  onPress,
}: {
  icon: LucideIcon
  label: string
  title: string
  reachable: boolean
  shown: boolean
  onPress: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      tabIndex={reachable ? 0 : -1}
      onClick={onPress}
      className={cn(
        "flex size-7 flex-none items-center justify-center rounded-md text-ps-text2 outline-none transition hover:bg-ps-raise hover:text-ps-text focus-visible:ring-2 focus-visible:ring-ps-link",
        !shown &&
          "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100",
      )}
    >
      <Icon aria-hidden="true" className="size-4" />
    </button>
  )
}

function DeleteQuestion({
  name,
  onDelete,
  onKeep,
}: {
  name: string
  onDelete: () => void
  onKeep: () => void
}) {
  return (
    <div
      role="alert"
      onKeyDown={(e) => {
        if (e.key === "Escape") onKeep()
      }}
      className="flex flex-col gap-2 rounded-md border border-ps-line p-2 text-sm"
    >
      <span className="break-words">{text.deleteQuestion(name)}</span>
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant="destructive"
          onClick={onDelete}
        >
          {text.delete}
        </Button>
        {/* Enter, pressed once too often, must not delete. */}
        <Button
          autoFocus
          type="button"
          size="sm"
          variant="outline"
          onClick={onKeep}
        >
          {text.keep}
        </Button>
      </div>
    </div>
  )
}
