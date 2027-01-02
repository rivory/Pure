import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react"
import { flushSync } from "react-dom"
import { Info, MoreHorizontal } from "lucide-react"
import { toAppError } from "@/api"
import { useActiveConnection } from "@/features/connections/queries"
import { useConnectionStore } from "@/features/connections/store"
import { hasRelations } from "@/features/relations/graph"
import { useRelationsStore } from "@/features/relations/store"
import { runTab } from "@/features/sql/run-controller"
import { needsQuotes } from "@/features/sql/schema-namespace"
import { useTabsStore } from "@/features/sql/tabs-store"
import { useVisibleRows } from "@/shared/hooks/use-visible-rows"
import { copy } from "@/shared/lib/copy"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { Input } from "@/shared/ui/input"
import { Skeleton } from "@/shared/ui/skeleton"
import { RelationIcon } from "./relation-icon"
import { treeScope, useExpandStore } from "./expand-store"
import { useRefreshSnapshot, useSnapshot } from "./queries"
import { TableActionDialog, type ActionTarget } from "./table-action-dialog"
import {
  browseSql,
  flattenTree,
  matchesElsewhere,
  relationId,
  schemaOptions,
  shownSchema,
  type TreeRow,
} from "./tree-rows"

const text = strings.schema
const actionText = strings.tableActions

// The height of a row (h-7), which says where each one is.
const ROW = 28

// Opens a tab on the database with the first rows of a table, and runs it.
export function browseTable(
  connectionUUID: string,
  database: string,
  schema: string,
  table: string,
): void {
  const sql = browseSql(schema, table)
  const id = useTabsStore.getState().openTab({
    connectionId: connectionUUID,
    database,
    queryText: sql,
    title: table,
  })
  void runTab(id, connectionUUID, sql, false, database)
}

// A row's name as it is typed in SQL: a table or an object outside public with
// its schema, a function without its argument types.
function sqlName(row: TreeRow): string {
  const quoted = (name: string) =>
    needsQuotes(name) ? `"${name.replaceAll('"', '""')}"` : name
  const name = row.name ?? row.label
  return row.schema !== "public"
    ? `${quoted(row.schema)}.${quoted(name)}`
    : quoted(name)
}

// The tables and objects of one database, with a filter and a menu for Refresh
// and the system schemas. `database` is "" for the connection's own. Only the rows
// on screen are in the page, and the one the keyboard is on: a schema can have
// 10,000 tables.
export function SchemaTree({ database }: { database: string }) {
  const activeKey = useConnectionStore((s) => s.activeKey)
  const scope = treeScope(activeKey, database)
  const { data: snapshot, error, isPending, refetch } = useSnapshot(database)
  const refresh = useRefreshSnapshot()
  const readAgain = () => {
    if (activeKey) refresh.mutate({ connectionKey: activeKey, database })
  }

  const openIds = useExpandStore((s) => s.open[scope])
  const filter = useExpandStore((s) => s.filter)
  const showSystem = useExpandStore((s) => s.showSystem)
  const chosen = useExpandStore((s) => s.schema[scope])
  const { toggle, setOpen, setFilter, setShowSystem, setSchema } =
    useExpandStore.getState()
  const schema = snapshot
    ? shownSchema(schemaOptions(snapshot, showSystem), chosen)
    : ""

  const rows = useMemo(
    () =>
      snapshot
        ? flattenTree(snapshot, {
            open: new Set(openIds ?? []),
            filter,
            schema,
          })
        : [],
    [snapshot, openIds, filter, schema],
  )
  const elsewhere = useMemo(
    () =>
      snapshot ? matchesElsewhere(snapshot, schema, filter, showSystem) : [],
    [snapshot, schema, filter, showSystem],
  )

  // Only partitioned tables open; without one, no room is kept for the arrow.
  const canOpen = useMemo(() => rows.some((r) => r.hasChildren), [rows])

  const [focusId, setFocusId] = useState<string | null>(null)
  const treeRef = useRef<HTMLDivElement>(null)
  // The row that was right-clicked.
  const [menuRow, setMenuRow] = useState<TreeRow | null>(null)
  // What a menu item does once the menu has closed.
  const afterMenu = useRef<(() => void) | null>(null)
  const currentIndex = useMemo(
    () =>
      Math.max(
        rows.findIndex((r) => r.id === focusId),
        0,
      ),
    [rows, focusId],
  )
  const current: TreeRow | undefined = rows[currentIndex]

  const scrollRef = useRef<HTMLDivElement>(null)
  const { from, to, measure } = useVisibleRows(scrollRef, rows.length, ROW)
  const drawn = rows.slice(from, to).map((row, i) => ({ row, index: from + i }))
  // The current row stays in the page wherever the list is scrolled to: it has
  // the focus, or Tab comes to it.
  if (current && currentIndex < from) {
    drawn.unshift({ row: current, index: currentIndex })
  } else if (current && currentIndex >= to) {
    drawn.push({ row: current, index: currentIndex })
  }

  // Another list starts at its top.
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    measure()
  }, [scope, schema, filter, measure])

  const focusRow = (id: string) => {
    const top = rows.findIndex((r) => r.id === id) * ROW
    const scroller = scrollRef.current
    if (scroller && top >= 0) {
      const { scrollTop, clientHeight } = scroller
      if (top < scrollTop) scroller.scrollTop = top
      else if (top + ROW > scrollTop + clientHeight)
        scroller.scrollTop = top + ROW - clientHeight
    }
    // The row must be in the page to get the focus.
    flushSync(() => {
      setFocusId(id)
      measure()
    })
    treeRef.current
      ?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true })
  }

  const structure = (row: TreeRow) => {
    if (row.kind === "relation" && activeKey) {
      useTabsStore.getState().openTable({
        connectionId: activeKey,
        database,
        schema: row.schema,
        table: row.label,
      })
    }
  }

  // The focus goes to the row first, so that closing the layer comes back to it.
  const relations = (row: TreeRow) => {
    if (!activeKey) return
    focusRow(row.id)
    useRelationsStore.getState().open({
      connectionId: activeKey,
      database,
      schema: row.schema,
      table: row.label,
    })
  }

  // The action being asked about. It stays while its dialog fades, and each has a
  // number, so that the next one starts afresh.
  const connection = useActiveConnection()
  const [asked, setAsked] = useState<{
    id: number
    open: boolean
    target: ActionTarget
  } | null>(null)
  const ask = (action: ActionTarget["action"], row: TreeRow) => {
    const { relation } = row
    if (!connection || !snapshot || !relation) return
    afterMenu.current = () => {
      focusRow(row.id)
      setAsked((last) => ({
        id: (last?.id ?? 0) + 1,
        open: true,
        target: {
          action,
          connection,
          database,
          databaseName: snapshot.database,
          schema: row.schema,
          relation,
        },
      }))
    }
  }
  const menuActions: ActionTarget["action"][] = []
  if (
    menuRow?.relation &&
    !snapshot?.schemas.find((s) => s.name === menuRow.schema)?.system
  ) {
    const { kind } = menuRow.relation
    menuActions.push("rename")
    if (kind === "matview") menuActions.push("refresh")
    if (kind === "table" || kind === "partitioned") menuActions.push("empty")
    menuActions.push("drop")
  }

  // The rows of a table, or its structure when the role may not read it.
  const browse = (row: TreeRow) => {
    if (row.kind !== "relation" || !activeKey) return
    if (row.canSelect) browseTable(activeKey, database, row.schema, row.label)
    else structure(row)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (!current) return
    const i = currentIndex
    const go = (index: number) => {
      const row = rows[Math.min(Math.max(index, 0), rows.length - 1)]
      if (row) focusRow(row.id)
    }

    switch (e.key) {
      case "ArrowDown":
        go(i + 1)
        break
      case "ArrowUp":
        go(i - 1)
        break
      case "Home":
        go(0)
        break
      case "End":
        go(rows.length - 1)
        break
      case "ArrowRight":
        if (!current.hasChildren) break
        if (current.open) go(i + 1)
        else setOpen(scope, current.id, true)
        break
      case "ArrowLeft":
        if (current.hasChildren && current.open) {
          setOpen(scope, current.id, false)
        } else {
          // The row above that is one level up.
          for (let j = i - 1; j >= 0; j--) {
            if (rows[j].depth < current.depth) {
              go(j)
              break
            }
          }
        }
        break
      case "Enter":
        if (e.altKey) structure(current)
        else browse(current)
        break
      case " ":
        if (current.hasChildren) toggle(scope, current.id)
        break
      default:
        return
    }
    e.preventDefault()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-1">
        <Input
          aria-label={text.filterLabel}
          placeholder={text.filterLabel}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="h-8"
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={text.menuLabel}
              className="size-8 flex-none"
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={refresh.isPending} onSelect={readAgain}>
              {text.refresh}
            </DropdownMenuItem>
            <DropdownMenuCheckboxItem
              checked={showSystem}
              onCheckedChange={setShowSystem}
            >
              {text.showSystem}
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
        {isPending ? (
          <div className="flex flex-col gap-2 p-2" role="status">
            {[90, 70, 80, 60].map((w) => (
              <Skeleton key={w} className="h-4" style={{ width: `${w}%` }} />
            ))}
          </div>
        ) : error ? (
          <div role="alert" className="flex flex-col gap-2 p-2 text-sm">
            <span className="text-ps-err">{text.loadFailed}</span>
            <span className="text-ps-text2">{toAppError(error).message}</span>
            <span className="font-mono text-xs text-ps-muted">
              {toAppError(error).code}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => void refetch()}
            >
              {text.retry}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <p className="p-2 text-xs text-ps-muted">
            {filter.trim()
              ? text.noMatch(filter.trim())
              : text.empty(schema || database)}
          </p>
        ) : (
          <ContextMenu>
            <ContextMenuTrigger>
              <div
                onContextMenu={(e) => {
                  // Only a row has a menu.
                  if (!(e.target as Element).closest("[data-row-id]"))
                    e.preventDefault()
                }}
                ref={treeRef}
                role="tree"
                aria-label={text.treeLabel}
                onKeyDown={onKeyDown}
                className="relative"
                style={{ height: rows.length * ROW }}
              >
                {drawn.map(({ row, index }) => (
                  <div
                    key={row.id}
                    role="treeitem"
                    data-row-id={row.id}
                    aria-level={row.depth + 1}
                    aria-posinset={row.position}
                    aria-setsize={row.siblings}
                    aria-expanded={row.hasChildren ? row.open : undefined}
                    aria-label={row.label}
                    title={
                      row.kind === "relation" && !row.canSelect
                        ? text.cannotRead
                        : undefined
                    }
                    tabIndex={row.id === current?.id ? 0 : -1}
                    onContextMenu={() => setMenuRow(row)}
                    onFocus={() => setFocusId(row.id)}
                    onClick={() => row.hasChildren && toggle(scope, row.id)}
                    onDoubleClick={() => browse(row)}
                    style={{
                      top: index * ROW,
                      paddingLeft: 8 + row.depth * 12,
                    }}
                    className={cn(
                      "group/row absolute inset-x-0 flex h-7 cursor-default items-center gap-2 rounded-md pr-2 text-sm outline-none hover:bg-ps-raise focus-visible:ring-2 focus-visible:ring-ps-link",
                      row.kind === "object" && "text-xs text-ps-text2",
                      !row.canSelect && "opacity-50",
                    )}
                  >
                    {canOpen && (
                      <span className="w-3 flex-none text-ps-muted" aria-hidden>
                        {row.hasChildren ? (row.open ? "⌄" : "›") : ""}
                      </span>
                    )}
                    {row.relation && <RelationIcon kind={row.relation.kind} />}
                    <span className="min-w-0 flex-1 truncate">{row.label}</span>
                    {row.kind === "relation" && (
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={strings.structure.showFor(row.label)}
                        title={strings.structure.show}
                        className="absolute right-1 flex size-6 items-center justify-center rounded-sm text-ps-text2 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/row:opacity-100 hover:text-ps-text"
                        onClick={(e) => {
                          e.stopPropagation() // and do not open the partitions
                          structure(row)
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        <Info aria-hidden="true" className="size-3.5" />
                      </button>
                    )}
                    {row.detail && (
                      <span
                        className={cn(
                          "flex-none font-mono text-xs text-ps-muted transition-opacity",
                          // Its place is the button's, which costs the name no room.
                          row.kind === "relation" &&
                            "group-hover/row:opacity-0 group-focus-visible/row:opacity-0",
                        )}
                      >
                        {row.detail}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent
              onClosed={() => {
                afterMenu.current?.()
                afterMenu.current = null
              }}
            >
              {menuRow?.kind === "relation" && (
                <ContextMenuItem
                  disabled={!menuRow.canSelect}
                  onSelect={() => browse(menuRow)}
                >
                  {text.selectRows}
                </ContextMenuItem>
              )}
              {menuRow?.kind === "relation" && (
                <ContextMenuItem onSelect={() => structure(menuRow)}>
                  {strings.structure.show}
                </ContextMenuItem>
              )}
              {menuRow?.relation &&
                hasRelations(
                  snapshot,
                  menuRow.schema,
                  menuRow.relation.kind,
                ) && (
                  <ContextMenuItem
                    onSelect={() => {
                      afterMenu.current = () => relations(menuRow)
                    }}
                  >
                    {strings.relations.show}
                  </ContextMenuItem>
                )}
              {menuRow && (
                <ContextMenuItem
                  onSelect={() => void copy(sqlName(menuRow), text.copiedName)}
                >
                  {text.copyName}
                </ContextMenuItem>
              )}
              <ContextMenuItem onSelect={readAgain}>
                {text.refresh}
              </ContextMenuItem>
              {menuRow && menuActions.length > 0 && <DropdownMenuSeparator />}
              {menuRow &&
                menuActions.map((action) => (
                  <ContextMenuItem
                    key={action}
                    disabled={!connection || connection.readOnly}
                    aria-describedby={
                      connection?.readOnly ? "tree-read-only" : undefined
                    }
                    className={
                      action === "drop"
                        ? "text-ps-err focus:text-ps-err"
                        : undefined
                    }
                    onSelect={() => ask(action, menuRow)}
                  >
                    {actionText.menu[action]}
                  </ContextMenuItem>
                ))}
              {menuActions.length > 0 && connection?.readOnly && (
                <DropdownMenuLabel
                  id="tree-read-only"
                  className="text-xs font-normal text-ps-muted"
                >
                  {actionText.readOnly}
                </DropdownMenuLabel>
              )}
            </ContextMenuContent>
          </ContextMenu>
        )}
      </div>

      {elsewhere.map((m) => (
        <button
          key={m.schema}
          type="button"
          onClick={() => setSchema(scope, m.schema)}
          className="flex-none rounded px-2 text-left text-xs text-ps-link hover:underline"
        >
          {text.matchesElsewhere(m.count, m.schema)}
        </button>
      ))}
      <p className="flex-none px-2 text-xs text-ps-muted">{text.hint}</p>
      {asked && (
        <TableActionDialog
          key={asked.id}
          target={asked.target}
          open={asked.open}
          onClose={() => setAsked({ ...asked, open: false })}
          onDone={(renamed) => {
            const { schema, relation } = asked.target
            if (renamed) setFocusId(relationId(schema, renamed))
            else if (asked.target.action === "drop") {
              const at = rows.findIndex(
                (r) => r.id === relationId(schema, relation.name),
              )
              setFocusId((rows[at + 1] ?? rows[at - 1])?.id ?? null)
            }
          }}
          onCloseAutoFocus={(e) => {
            // Its row can be gone: the focus goes to the current one.
            const { schema, relation } = asked.target
            const id = CSS.escape(relationId(schema, relation.name))
            if (treeRef.current?.querySelector(`[data-row-id="${id}"]`)) return
            e.preventDefault()
            treeRef.current
              ?.querySelector<HTMLElement>('[tabindex="0"]')
              ?.focus({ preventScroll: true })
          }}
        />
      )}
    </div>
  )
}
