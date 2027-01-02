import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppError, connections, query } from "@/api"
import { Toaster } from "@/shared/ui/sonner"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { QueryTabs } from "./query-tabs"
import { stagedCount, useStagedStore } from "./results/staged-store"
import { useSessionStore } from "./session-store"
import { useTabsStore } from "./tabs-store"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn() },
  clipboard: { setText: vi.fn() },
  query: {
    openSession: vi.fn(),
    closeSession: vi.fn(),
    run: vi.fn(),
    rerun: vi.fn(),
    cancel: vi.fn(),
    getPage: vi.fn(),
    getSortedPage: vi.fn(),
    newRunId: vi.fn(),
    statements: vi.fn(),
    hold: vi.fn(),
    rowIds: vi.fn(),
    rowValues: vi.fn(),
    locate: vi.fn(),
    preview: vi.fn(),
    apply: vi.fn(),
  },
}))

const column = (name: string, typeName: string) => ({
  name,
  typeName,
  typeOid: 25,
  tableOid: 1,
})
const columns = [
  column("id", "int4"),
  column("name", "text"),
  column("note", "text"),
  column("total", "numeric"),
  column("twice", "int4"),
]
const can = { key: false, editable: true, notNull: false, insertable: true }
const edit = {
  table: "public.t",
  canDelete: true,
  canInsert: true,
  columns: [
    { ...can, attnum: 1, key: true, editable: false, default: "nextval('s')" },
    { ...can, attnum: 2, notNull: true },
    { ...can, attnum: 3 },
    { ...can, attnum: 4, default: "0" },
    {
      ...can,
      attnum: 5,
      editable: false,
      insertable: false,
      insertReason: "The database computes this column.",
    },
  ],
}
const ROWS = [
  [1, "Hana", null, "1.50", 2],
  [2, "Bo", "x", "2", 4],
]

function result(rows: unknown[][] = ROWS, over: object = {}) {
  return {
    statements: [
      {
        index: 0,
        start: 0,
        end: 8,
        command: "SELECT",
        rowsAffected: 0,
        durationMs: 14,
        set: {
          id: "set-1",
          columns,
          rows,
          rowCount: rows.length,
          truncated: false,
          edit,
          ...over,
        },
      },
    ],
    skipped: 0,
    txStatus: "idle",
    durationMs: 14,
  } as never
}

const review = {
  tables: [{ table: "public.t", updates: 0, deletes: 0, inserts: 2 }],
  changes: [
    {
      index: 0,
      kind: "insert",
      table: "public.t",
      key: [],
      cells: [
        { column: "name", before: null, after: "Ana" },
        { column: "note", before: null, after: null },
      ],
    },
    { index: 1, kind: "insert", table: "public.t", key: [], cells: [] },
  ],
  sql: "INSERT INTO public.t (name) VALUES ('Ana')",
}

async function show(rows: unknown[][] = ROWS, over = {}) {
  vi.mocked(query.run).mockResolvedValue(result(rows, over))
  useTabsStore.setState({
    tabs: [
      {
        kind: "query",
        id: "t1",
        title: "Query 1",
        queryText: "select * from t",
        database: "shop",
      },
    ],
    activeTabId: "t1",
  })
  const user = userEvent.setup()
  renderWithProviders(
    <>
      <QueryTabs selectedConnection={makeConnection({ uuid: "conn-1" })} />
      <Toaster />
    </>,
  )
  await user.click(screen.getByRole("button", { name: /^Run/ }))
  await waitFor(() => expect(region()).not.toBeNull())
  return user
}

type User = ReturnType<typeof userEvent.setup>
const region = () => document.querySelector<HTMLElement>("[data-rows]")!
const cellOf = (lines: string, n: number, column: number) => {
  const line = region().querySelectorAll(lines)[n]
  return line.querySelectorAll<HTMLElement>("td[data-column]")[column]
}
const cell = (row: number, column: number) => cellOf("tbody tr", row, column)
const newCell = (n: number, column: number) =>
  cellOf("[data-new-row]", n - 1, column)
const field = () => screen.getByRole("textbox", { name: / of new row / })
const staged = () => useStagedStore.getState().sets["set-1"]?.rows
const addRow = (user: User) =>
  user.click(screen.getByRole("button", { name: "Add row" }))
const menu = async (user: User, at: HTMLElement, name: string) => {
  fireEvent.contextMenu(at)
  await user.click(await screen.findByRole("menuitem", { name }))
}

beforeEach(() => {
  vi.resetAllMocks()
  toast.dismiss()
  useSessionStore.setState({ runs: {} })
  useStagedStore.setState(useStagedStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  let n = 0
  vi.mocked(query.newRunId).mockImplementation(() => `run-${++n}`)
  vi.mocked(query.openSession).mockResolvedValue("session-1")
  vi.mocked(query.closeSession).mockResolvedValue()
  vi.mocked(query.hold).mockResolvedValue()
  vi.mocked(query.preview).mockResolvedValue(review as never)
  vi.mocked(connections.list).mockResolvedValue([
    makeConnection({ uuid: "conn-1", name: "local-dev" }),
  ])
  vi.mocked(query.statements).mockImplementation(async (script) => [
    { sql: script, start: 0, end: script.length },
  ])
})

describe("adding a row", () => {
  it("opens the first cell the database has no value for, and Tab fills the rest", async () => {
    const user = await show()

    await addRow(user)
    expect(field()).toHaveAccessibleName("name of new row 1")
    expect(field()).toHaveFocus()
    await user.keyboard("Ana{Tab}")
    expect(field()).toHaveAccessibleName("note of new row 1")
    await user.keyboard("{Tab}12{Tab}")

    // The computed column is passed over.
    expect(screen.queryByRole("textbox", { name: / of new row / })).toBeNull()
    expect(staged()[-1]).toMatchObject({
      added: true,
      cells: { 1: { value: "Ana" }, 3: { value: "12" } },
    })
    expect(Object.keys(staged()[-1].cells)).toEqual(["1", "3"])
    // A row counts once, whatever it holds.
    expect(screen.getByText("1 change staged")).toBeInTheDocument()
    expect(query.hold).toHaveBeenCalledWith("set-1", true)
    expect(query.apply).not.toHaveBeenCalled()
  })

  it("says what a cell without a value will get", async () => {
    const user = await show()
    await addRow(user)
    await user.keyboard("{Escape}")

    expect(newCell(1, 0)).toHaveTextContent(/^default$/)
    expect(newCell(1, 0)).toHaveAttribute(
      "title",
      expect.stringContaining("nextval('s')"),
    )
    expect(newCell(1, 1)).toHaveTextContent(/^required$/)
    expect(newCell(1, 2)).toHaveTextContent(/^default$/)
    expect(newCell(1, 2)).toHaveAttribute(
      "title",
      expect.stringContaining("NULL"),
    )
    expect(newCell(1, 4)).toHaveTextContent(/^auto$/)

    await user.dblClick(newCell(1, 4))
    expect(
      await screen.findByText("The database computes this column."),
    ).toBeVisible()
  })

  it("keeps the default, NULL and an empty text apart", async () => {
    const user = await show()
    await addRow(user)
    await user.keyboard("{Escape}")

    await user.dblClick(newCell(1, 2))
    await user.keyboard("a{Backspace}{Enter}")
    expect(staged()[-1].cells[2].value).toBe("")
    await menu(user, newCell(1, 2), "Set NULL")
    expect(staged()[-1].cells[2].value).toBeNull()
    expect(newCell(1, 2)).toHaveTextContent("NULL")
    await menu(user, newCell(1, 2), "Use the default")
    expect(staged()[-1].cells).toEqual({})
    expect(newCell(1, 2)).toHaveTextContent("default")

    fireEvent.contextMenu(newCell(1, 1))
    expect(
      await screen.findByRole("menuitem", { name: "Set NULL" }),
    ).toHaveAttribute("aria-disabled", "true")
  })

  it("adds to a table without rows", async () => {
    const user = await show([])
    await addRow(user)
    await user.keyboard("Ana{Enter}")
    expect(newCell(1, 1)).toHaveTextContent("Ana")
  })

  it("is not offered when the rows are read-only or the role may not", async () => {
    await show(ROWS, { edit: { ...edit, canInsert: false } })
    expect(screen.queryByRole("button", { name: "Add row" })).toBeNull()
    fireEvent.contextMenu(cell(0, 1))
    await screen.findByRole("menuitem", { name: "Delete row" })
    expect(screen.queryByRole("menuitem", { name: "Duplicate row" })).toBeNull()
  })
})

describe("the new rows", () => {
  it("are discarded with their button, the menu and the Delete key", async () => {
    const user = await show()
    for (const name of ["a", "b", "c"]) {
      await addRow(user)
      await user.keyboard(`${name}{Enter}`)
    }
    expect(stagedCount("t1")).toBe(3)

    await user.click(screen.getByRole("button", { name: "Discard new row 2" }))
    expect(newCell(2, 1)).toHaveTextContent("c")
    await menu(user, newCell(1, 1), "Discard new row")
    await user.click(newCell(1, 1))
    await user.keyboard("{Delete}")

    expect(staged()).toBeUndefined()
    expect(query.rowIds).not.toHaveBeenCalled()
    expect(query.hold).toHaveBeenLastCalledWith("set-1", false)
  })

  it("are reached with the arrows and opened with F2", async () => {
    const user = await show()
    await addRow(user)
    await user.keyboard("{Escape}")
    await user.click(cell(1, 1))

    await user.keyboard("{ArrowDown}{F2}")
    expect(field()).toHaveAccessibleName("name of new row 1")
    await user.keyboard("{Escape}{ArrowUp}")

    expect(cell(1, 1).closest("tr")).toHaveAttribute("aria-selected", "true")
    expect(newCell(1, 1).closest("tr")).toHaveAttribute(
      "aria-selected",
      "false",
    )
  })
})

describe("duplicating a row", () => {
  it("copies what is on screen, with the changes staged on it", async () => {
    vi.mocked(query.rowValues).mockResolvedValue([
      { column: 1, value: "Hana" },
      { column: 2, value: null },
      { column: 3, value: "1.50" },
    ])
    const user = await show()
    await user.dblClick(cell(0, 1))
    await user.clear(screen.getByRole("textbox", { name: /name of row/ }))
    await user.keyboard("Ana{Enter}")

    await menu(user, cell(0, 1), "Duplicate row")
    await waitFor(() => expect(staged()[-1]).toBeDefined())

    expect(query.rowValues).toHaveBeenCalledWith("session-1", "set-1", 0)
    expect(staged()[-1].cells).toMatchObject({
      1: { value: "Ana" },
      2: { value: null },
      3: { value: "1.50" },
    })
    // The key is not copied.
    expect(newCell(1, 0)).toHaveTextContent("default")
    // The copy is the row gone to.
    await waitFor(() => expect(region()).toHaveFocus())
    await user.keyboard("{F2}")
    expect(field()).toHaveValue("Ana")
  })

  it("adds nothing when the row cannot be read", async () => {
    vi.mocked(query.rowValues).mockRejectedValue(
      new AppError("CONFLICT", "This row changed since it was read."),
    )
    const user = await show()
    await menu(user, cell(0, 1), "Duplicate row")
    expect(await screen.findByText("The row was not copied")).toBeVisible()
    expect(staged()).toBeUndefined()
  })
})

describe("applying new rows", () => {
  async function toReview() {
    const user = await show()
    await addRow(user)
    await user.keyboard("Ana{Enter}")
    await menu(user, newCell(1, 2), "Set NULL")
    await addRow(user)
    await user.keyboard("{Escape}")
    await user.click(screen.getByRole("button", { name: /^Review/ }))
    return { user, dialog: await screen.findByRole("dialog") }
  }
  const apply = (user: User, dialog: HTMLElement) =>
    user.click(within(dialog).getByRole("button", { name: /^Apply/ }))

  it("reviews them, sends only the values given, and goes to the rows", async () => {
    vi.mocked(query.apply).mockResolvedValue({
      applied: true,
      updated: 0,
      deleted: 0,
      inserted: 2,
      added: ["k1", "k2"],
    } as never)
    vi.mocked(query.rerun).mockResolvedValue(
      result([...ROWS, [3, "Ana", null, "0", 6]], { id: "set-2" }),
    )
    vi.mocked(query.locate).mockResolvedValue([2])
    const { user, dialog } = await toReview()

    expect(dialog).toHaveTextContent("public.t: 2 rows added")
    const lines = within(dialog).getAllByRole("row")
    expect(lines[1]).toHaveTextContent("New row 1name–Ana")
    expect(lines[2]).toHaveTextContent("New row 1note–NULL")
    expect(lines[3]).toHaveTextContent("New row 2whole row–all defaults")
    await apply(user, dialog)

    expect(vi.mocked(query.apply).mock.calls[0][2]).toEqual([
      {
        resultId: "set-1",
        row: -1,
        kind: "insert",
        set: [
          { column: 1, value: "Ana" },
          { column: 2, value: null },
        ],
      },
      { resultId: "set-1", row: -2, kind: "insert", set: [] },
    ])
    expect(
      await screen.findByText("2 rows added in public.t"),
    ).toBeInTheDocument()
    expect(query.locate).toHaveBeenCalledWith("set-2", ["k1", "k2"], -1, false)
    await waitFor(() =>
      expect(cell(2, 1).closest("tr")).toHaveAttribute("aria-selected", "true"),
    )
    // The other one was filtered out.
    expect(
      await screen.findByText("The new row is not in these results"),
    ).toBeInTheDocument()
    expect(stagedCount("t1")).toBe(0)
  })

  it("says which row was refused and why, and keeps the rows", async () => {
    vi.mocked(query.apply).mockResolvedValue({
      applied: false,
      failed: {
        index: 1,
        code: "INTERNAL",
        message: 'duplicate key value violates unique constraint "t_pkey"',
        detail: "Key (id)=(1) already exists.",
      },
    } as never)
    const { user, dialog } = await toReview()
    await apply(user, dialog)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(
      'New row 2: duplicate key value violates unique constraint "t_pkey". Nothing was written.Key (id)=(1) already exists.',
    )
    const failed = document.querySelectorAll("[data-failed]")
    expect(failed).toHaveLength(1)
    expect(failed[0]).toHaveTextContent("New row 2")
    await user.click(screen.getByRole("button", { name: "Keep editing" }))
    expect(stagedCount("t1")).toBe(2)
    expect(query.rerun).not.toHaveBeenCalled()
  })
})
