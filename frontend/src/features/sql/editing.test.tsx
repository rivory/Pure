import { Fragment, StrictMode } from "react"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useShortcuts } from "@/app/use-shortcuts"
import { useCommandRegistry } from "@/app/commands/registry"
import { AppError, connections, query } from "@/api"
import { Toaster } from "@/shared/ui/sonner"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { requestCloseTab } from "./close-tab"
import { QueryTabs } from "./query-tabs"
import { stagedCount, useStagedStore } from "./results/staged-store"
import { runTab } from "./run-controller"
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
    find: vi.fn(),
    copyResult: vi.fn(),
    newRunId: vi.fn(),
    statements: vi.fn(),
    hold: vi.fn(),
    rowIds: vi.fn(),
    cellText: vi.fn(),
    preview: vi.fn(),
    apply: vi.fn(),
  },
}))

const save = vi.fn()
const can = { attnum: 1, key: false, editable: true, notNull: false }
const columns = [
  { name: "id", typeName: "int4", typeOid: 23, tableOid: 1 },
  { name: "name", typeName: "text", typeOid: 25, tableOid: 1 },
  { name: "data", typeName: "jsonb", typeOid: 3802, tableOid: 1 },
  { name: "code", typeName: "text", typeOid: 25, tableOid: 1 },
]
const edit = {
  table: "public.t",
  canDelete: true,
  columns: [
    { ...can, key: true, editable: false, reason: "It is the key." },
    can,
    can,
    { ...can, notNull: true },
  ],
}
const ROWS = [
  [1, "Hana", '{"a":1}', "x"],
  [2, null, null, "y"],
  [3, "", null, "z"],
]

function result(rows: unknown[][] = ROWS, over: Record<string, unknown> = {}) {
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

const review = (n = 1) => ({
  tables: [{ table: "public.t", updates: n, deletes: 0 }],
  changes: Array.from({ length: n }, (_, index) => ({
    index,
    kind: "update",
    table: "public.t",
    key: [{ column: "id", before: String(index + 1) }],
    cells: [{ column: "name", before: "Hana", after: "Ana" }],
  })),
  sql: "UPDATE public.t",
})

function Window() {
  useShortcuts()
  return (
    <>
      <QueryTabs selectedConnection={makeConnection({ uuid: "conn-1" })} />
      <Toaster />
    </>
  )
}

// The table with its rows, as after a run.
async function show(
  rows: unknown[][] = ROWS,
  over = {},
  Mode: typeof Fragment = Fragment,
) {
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
      {
        kind: "query",
        id: "t2",
        title: "Query 2",
        queryText: "",
        database: "",
      },
    ],
    activeTabId: "t1",
  })
  const user = userEvent.setup()
  renderWithProviders(
    <Mode>
      <Window />
    </Mode>,
  )
  await user.click(screen.getByRole("button", { name: /^Run/ }))
  await waitFor(() => expect(region()).not.toBeNull())
  return user
}

const region = () => document.querySelector<HTMLElement>("[data-rows]")!
// A cell by its place on screen, from 0.
const cell = (row: number, column: number) => {
  const lines = region().querySelectorAll("tbody tr")
  return lines[row].querySelectorAll<HTMLElement>("td[data-column]")[column]
}
const field = () => screen.getByRole("textbox", { name: / of row / })
const staged = () => useStagedStore.getState().sets["set-1"]?.rows

type User = ReturnType<typeof userEvent.setup>
async function change(user: User, row: number, column: number, value: string) {
  await user.dblClick(cell(row, column))
  await user.clear(field())
  if (value) await user.type(field(), value)
  await user.keyboard("{Enter}")
}

beforeEach(() => {
  vi.resetAllMocks()
  toast.dismiss()
  useSessionStore.setState({ runs: {} })
  useStagedStore.setState(useStagedStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useCommandRegistry.setState({ commands: {} })
  useCommandRegistry.getState().register([
    {
      id: "tabs.save",
      group: "tabs",
      title: "Save",
      icon: () => null,
      shortcut: { key: "s" },
      run: save,
    } as never,
  ])
  let n = 0
  vi.mocked(query.newRunId).mockImplementation(() => `run-${++n}`)
  vi.mocked(query.openSession).mockResolvedValue("session-1")
  vi.mocked(query.closeSession).mockResolvedValue()
  vi.mocked(query.cancel).mockResolvedValue()
  vi.mocked(query.hold).mockResolvedValue()
  vi.mocked(query.preview).mockResolvedValue(review() as never)
  vi.mocked(connections.list).mockResolvedValue([
    makeConnection({ uuid: "conn-1", name: "local-dev" }),
  ])
  vi.mocked(query.statements).mockImplementation(async (script) => [
    { sql: script, start: 0, end: script.length },
  ])
})

describe("editing a cell", () => {
  it("stages with Enter, and says nothing is written", async () => {
    const user = await show()

    await change(user, 0, 1, "Ana")

    expect(staged()).toEqual({
      0: { deleted: false, cells: { 1: { value: "Ana", original: "Hana" } } },
    })
    expect(cell(0, 1)).toHaveTextContent("Ana")
    expect(cell(0, 1)).toHaveAttribute("title", "Was Hana")
    expect(screen.getByText("1 change staged")).toBeInTheDocument()
    expect(query.hold).toHaveBeenCalledWith("set-1", true)
    expect(query.apply).not.toHaveBeenCalled()
    // Enter did not run the query again.
    expect(query.run).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["Escape", "{Escape}"],
    ["Enter with nothing typed", "{Enter}"],
  ])("stages nothing with %s", async (_, keys) => {
    const user = await show()

    await user.dblClick(cell(1, 1))
    await user.keyboard(keys)

    expect(staged()).toBeUndefined()
    expect(region()).toHaveFocus()
  })

  it("keeps NULL and an empty text apart", async () => {
    const user = await show()

    // NULL, typed in and cleared.
    await user.dblClick(cell(1, 1))
    expect(field()).toHaveValue("")
    await user.type(field(), "a")
    await user.clear(field())
    await user.keyboard("{Enter}")
    // A text, cleared.
    await change(user, 0, 1, "")
    // An empty text, set to NULL.
    fireEvent.contextMenu(cell(2, 1))
    await user.click(await screen.findByRole("menuitem", { name: "Set NULL" }))

    expect(staged()[1].cells[1]).toEqual({ value: "", original: null })
    expect(staged()[0].cells[1]).toEqual({ value: "", original: "Hana" })
    expect(staged()[2].cells[1]).toEqual({ value: null, original: "" })
  })

  it("forgets a change that puts the old value back", async () => {
    const user = await show()

    await change(user, 0, 1, "Ana")
    await change(user, 0, 1, "Hana")

    expect(staged()).toBeUndefined()
    expect(query.hold).toHaveBeenLastCalledWith("set-1", false)
  })

  it("keeps the kind of line breaks, and refuses a mix", async () => {
    const user = await show([
      [1, "a\r\nb", null, ""],
      [2, "a\r\nb\nc", null, ""],
    ])

    await user.dblClick(cell(0, 1))
    fireEvent.change(field(), { target: { value: "a\nb\nc" } })
    await user.keyboard("{Enter}")
    await user.dblClick(cell(1, 1))

    expect(staged()[0].cells[1].value).toBe("a\r\nb\r\nc")
    expect(screen.queryByRole("textbox", { name: / of row / })).toBeNull()
  })

  it("keeps a date on one line, and gives a long text more", async () => {
    const user = await show()
    await user.dblClick(cell(0, 1))
    await user.clear(field())
    await user.type(field(), "2026-12-31 12:34:56.789012+00")
    expect(field()).toHaveAttribute("rows", "1")
    expect(field()).toHaveAttribute("wrap", "off")

    await user.type(field(), "x".repeat(40))
    expect(field()).toHaveAttribute("rows", "2")
    expect(field()).toHaveAttribute("wrap", "soft")
  })

  it("adds a line with Shift+Enter and runs nothing", async () => {
    const user = await show()

    await user.dblClick(cell(0, 3))
    await user.keyboard("{ArrowRight}{Shift>}{Enter}{/Shift}b")
    await user.keyboard("{Meta>}{Enter}{/Meta}")

    expect(staged()[0].cells[3].value).toMatch(/\nb$/)
    expect(query.run).toHaveBeenCalledTimes(1)
  })

  it("reads a value again when the grid does not hold it as it is", async () => {
    vi.mocked(query.cellText).mockResolvedValue('{"a": 1.0}')
    const user = await show()

    await user.dblClick(cell(0, 2))
    await waitFor(() => expect(field()).toHaveValue('{"a": 1.0}'))
    fireEvent.change(field(), { target: { value: "{}" } })
    await user.keyboard("{Enter}")

    expect(query.cellText).toHaveBeenCalledWith("session-1", "set-1", 0, 2)
    expect(staged()[0].cells[2]).toEqual({
      value: "{}",
      original: '{"a": 1.0}',
    })
  })

  it("reads one cell at a time, once each", async () => {
    const answers: ((text: string) => void)[] = []
    vi.mocked(query.cellText).mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    )
    const user = await show(ROWS, {}, StrictMode)

    await user.dblClick(cell(0, 2))
    await user.keyboard("{Escape}")
    await user.dblClick(cell(0, 2))
    expect(query.cellText).toHaveBeenCalledTimes(1)
    answers[0]("first")
    await waitFor(() => expect(query.cellText).toHaveBeenCalledTimes(2))
    answers[1]("second")

    await waitFor(() => expect(field()).toHaveValue("second"))
  })

  it("closes when the value cannot be read", async () => {
    vi.mocked(query.cellText).mockRejectedValue(
      new AppError("CONFLICT", "This cell changed since it was read."),
    )
    const user = await show()

    await user.dblClick(cell(0, 2))

    expect(await screen.findByText(/changed since it was read/)).toBeVisible()
    expect(screen.queryByRole("textbox", { name: / of row / })).toBeNull()
  })

  it("opens with F2, and Tab goes to the next cell that can be edited", async () => {
    const user = await show()

    await user.click(cell(1, 1))
    await user.keyboard("{F2}")
    await user.type(field(), "Bo")
    await user.keyboard("{Tab}")

    expect(field()).toHaveAccessibleName("data of row 2")
    expect(staged()[1].cells[1].value).toBe("Bo")
  })

  it("says why a cell cannot be edited", async () => {
    const user = await show()
    await user.dblClick(cell(0, 0))
    expect(await screen.findByText("It is the key.")).toBeVisible()
    expect(screen.queryByRole("textbox", { name: / of row / })).toBeNull()
  })

  it("offers no change in a result that is read-only", async () => {
    const user = await show(ROWS, {
      edit: { reason: "This is a view.", table: "", columns: [] },
    })

    fireEvent.contextMenu(cell(0, 1))
    await screen.findByRole("menuitem", { name: "Copy value" })
    expect(screen.queryByRole("menuitem", { name: "Delete row" })).toBeNull()
    await user.keyboard("{Escape}")
    await user.dblClick(cell(0, 1))

    expect(await screen.findByText("This is a view.")).toBeVisible()
  })

  it("leaves NULL out where the column takes none", async () => {
    await show()
    fireEvent.contextMenu(cell(0, 3))
    expect(
      await screen.findByRole("menuitem", { name: "Set NULL" }),
    ).toHaveAttribute("aria-disabled", "true")
  })
})

describe("staging while the rows are sorted", () => {
  it("names the row as it was read, and keeps it through the sort", async () => {
    vi.mocked(query.getSortedPage).mockResolvedValue({
      rows: [ROWS[2], ROWS[1], ROWS[0]],
      offset: 0,
      total: 3,
      rowIds: [2, 1, 0],
    })
    const user = await show()
    await change(user, 0, 1, "Ana")

    await user.click(screen.getByRole("button", { name: /^id/ }))
    await waitFor(() => expect(cell(0, 0)).toHaveTextContent("3"))

    // The change followed its row to the last place.
    expect(cell(2, 1)).toHaveTextContent("Ana")
    expect(cell(0, 1)).not.toHaveAttribute("data-staged")

    await change(user, 0, 1, "Cy")
    fireEvent.contextMenu(cell(1, 1))
    await user.click(
      await screen.findByRole("menuitem", { name: "Delete row" }),
    )

    expect(staged()[2].cells[1].value).toBe("Cy")
    expect(staged()[1].deleted).toBe(true)
    expect(screen.getByText("3 changes staged")).toBeInTheDocument()
  })

  it("asks which rows a selection is before it deletes them", async () => {
    vi.mocked(query.rowIds).mockResolvedValue([7, 5])
    const user = await show()
    await user.click(cell(0, 1))
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}")

    fireEvent.contextMenu(cell(0, 1))
    await user.click(
      await screen.findByRole("menuitem", { name: "Delete 2 rows" }),
    )

    expect(query.rowIds).toHaveBeenCalledWith("set-1", -1, false, [
      { from: 0, to: 1 },
    ])
    await waitFor(() => expect(Object.keys(staged())).toEqual(["5", "7"]))
  })

  it.each(["Delete", "Backspace"])(
    "deletes the selected rows with %s, not from inside a cell",
    async (key) => {
      vi.mocked(query.rowIds).mockResolvedValue([0])
      const user = await show()
      await user.dblClick(cell(0, 1))
      await user.keyboard(`{${key}}`)
      await user.keyboard("{Escape}")
      expect(query.rowIds).not.toHaveBeenCalled()

      await user.click(cell(0, 1))
      await user.keyboard(`{${key}}`)
      await waitFor(() => expect(staged()[0].deleted).toBe(true))
    },
  )

  it("says why the Delete key deletes nothing", async () => {
    const user = await show(ROWS, { edit: { ...edit, canDelete: false } })
    await user.click(cell(0, 1))
    await user.keyboard("{Delete}")

    expect(await screen.findByText(/You may not delete rows/)).toBeVisible()
    expect(query.rowIds).not.toHaveBeenCalled()
  })

  it("takes a delete back", async () => {
    const user = await show()
    fireEvent.contextMenu(cell(0, 1))
    await user.click(
      await screen.findByRole("menuitem", { name: "Delete row" }),
    )
    await user.dblClick(cell(0, 1))
    expect(screen.queryByRole("textbox", { name: / of row / })).toBeNull()

    fireEvent.contextMenu(cell(0, 1))
    await user.click(await screen.findByRole("menuitem", { name: "Keep row" }))

    expect(staged()).toBeUndefined()
  })
})

describe("the review", () => {
  const applied = { applied: true, updated: 1, deleted: 0, durationMs: 3 }

  it("applies what was reviewed and shows the rows again", async () => {
    vi.mocked(query.apply).mockResolvedValue(applied as never)
    vi.mocked(query.rerun).mockResolvedValue(
      result([[1, "Ana", null, "x"]], { id: "set-2" }),
    )
    const user = await show()
    await change(user, 0, 1, "Ana")

    await user.click(screen.getByRole("button", { name: /^Review/ }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("Review 1 change to public.t")
    expect(dialog).toHaveTextContent("It runs in one transaction on local-dev")
    expect(dialog).toHaveTextContent("This cannot be undone.")
    expect(
      within(dialog).getByRole("button", { name: "Keep editing" }),
    ).toHaveFocus()
    await user.click(within(dialog).getByRole("button", { name: /^Apply/ }))

    expect(query.apply).toHaveBeenCalledWith(
      "session-1",
      "run-2",
      [
        {
          resultId: "set-1",
          row: 0,
          kind: "update",
          set: [{ column: 1, value: "Ana" }],
        },
      ],
      false,
    )
    expect(await screen.findByText("1 row updated in public.t")).toBeVisible()
    expect(query.rerun).toHaveBeenCalledWith(
      "session-1",
      "run-3",
      "select * from t",
    )
    await waitFor(() => expect(cell(0, 1)).toHaveTextContent("Ana"))
    expect(stagedCount("t1")).toBe(0)
    expect(query.run).toHaveBeenCalledTimes(1)
  })

  it("keeps the sort and the page when the rows are shown again", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => [i, `n${i}`, null, ""])
    vi.mocked(query.apply).mockResolvedValue(applied as never)
    vi.mocked(query.rerun).mockResolvedValue(result(rows, { id: "set-2" }))
    vi.mocked(query.getSortedPage).mockImplementation(
      async (_id, offset, limit) => ({
        rows: rows.slice(offset, offset + limit),
        offset,
        total: 30,
        rowIds: rows.slice(offset, offset + limit).map((r) => r[0] as number),
      }),
    )
    const user = await show(rows)
    useSessionStore.getState().patch("t1", {
      pageSize: 25,
      sort: { "set-1": { column: 1, desc: true } },
      pageIndex: { "set-1": 1 },
    })
    useStagedStore
      .getState()
      .stageCell({ tabId: "t1", setId: "set-1", row: 0, column: 1 }, "x", "n0")
    await user.click(await screen.findByRole("button", { name: /^Review/ }))
    await user.click(await screen.findByRole("button", { name: /^Apply/ }))

    await waitFor(() =>
      expect(query.getSortedPage).toHaveBeenCalledWith("set-2", 25, 5, 1, true),
    )
    expect(useSessionStore.getState().runs.t1).toMatchObject({
      sort: { "set-2": { column: 1, desc: true } },
      pageIndex: { "set-2": 1 },
    })
  })

  it("stays open with the reason when someone else changed the row", async () => {
    const message = "Someone else changed this row. Nothing was written."
    vi.mocked(query.preview).mockResolvedValue(review(2) as never)
    vi.mocked(query.apply).mockResolvedValue({
      applied: false,
      updated: 0,
      deleted: 0,
      durationMs: 3,
      failed: { index: 1, code: "CONFLICT", message },
    } as never)
    const user = await show()
    await change(user, 0, 1, "Ana")
    await user.click(screen.getByRole("button", { name: /^Review/ }))
    await user.click(await screen.findByRole("button", { name: /^Apply/ }))

    expect(await screen.findByRole("alert")).toHaveTextContent(message)
    const failed = document.querySelectorAll("[data-failed]")
    expect(failed).toHaveLength(1)
    expect(failed[0]).toHaveTextContent("2")
    await user.click(screen.getByRole("button", { name: "Keep editing" }))

    expect(stagedCount("t1")).toBe(1)
    expect(query.rerun).not.toHaveBeenCalled()
  })

  it("says that nothing was written when the database refuses", async () => {
    vi.mocked(query.apply).mockResolvedValue({
      applied: false,
      failed: { index: 0, code: "INTERNAL", message: "violates check c" },
    } as never)
    const user = await show()
    await change(user, 0, 1, "Ana")
    await user.click(screen.getByRole("button", { name: /^Review/ }))
    await user.click(await screen.findByRole("button", { name: /^Apply/ }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "violates check c. Nothing was written.",
    )
  })

  it("asks once more on production", async () => {
    vi.mocked(query.apply).mockRejectedValueOnce(
      new AppError("CONFIRM_PRODUCTION", "production", {
        detail: "UPDATE public.t",
      }),
    )
    vi.mocked(query.apply).mockResolvedValueOnce(applied as never)
    vi.mocked(query.rerun).mockResolvedValue(result())
    const user = await show()
    await change(user, 0, 1, "Ana")
    await user.click(screen.getByRole("button", { name: /^Review/ }))
    await user.click(await screen.findByRole("button", { name: /^Apply/ }))

    const guard = await screen.findByRole("alertdialog")
    expect(guard).toHaveTextContent("This writes to a production database")
    await user.click(within(guard).getByRole("button", { name: "Run anyway" }))

    await waitFor(() => expect(query.apply).toHaveBeenCalledTimes(2))
    expect(vi.mocked(query.apply).mock.calls[1][3]).toBe(true)
  })

  it("drops the changes and says so when the connection is lost", async () => {
    vi.mocked(query.apply).mockRejectedValue(
      new AppError(
        "CONN_REFUSED",
        "Could not tell whether the changes were saved.",
      ),
    )
    const user = await show()
    await change(user, 0, 1, "Ana")
    await user.click(screen.getByRole("button", { name: /^Review/ }))
    await user.click(await screen.findByRole("button", { name: /^Apply/ }))

    expect(await screen.findByText("1 staged change was dropped")).toBeVisible()
    expect(
      screen.getAllByText("Could not tell whether the changes were saved."),
    ).not.toHaveLength(0)
    expect(stagedCount("t1")).toBe(0)
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(query.rerun).not.toHaveBeenCalled()
  })

  async function reviewDelete(over: object) {
    vi.mocked(query.preview).mockResolvedValue({
      ...review(),
      ...over,
    } as never)
    const user = await show()
    fireEvent.contextMenu(cell(0, 1))
    await user.click(
      await screen.findByRole("menuitem", { name: "Delete row" }),
    )
    await user.click(screen.getByRole("button", { name: /^Review/ }))
    return screen.findByRole("dialog")
  }

  it("names the tables that a delete changes too, as it opens", async () => {
    const dialog = await reviewDelete({
      linked: [
        { table: "public.lines", action: "delete", rows: 1000, more: true },
        { table: "public.notes", action: "delete" },
        { table: "public.tags", action: "delete", rows: 0 },
        { table: "public.users", action: "clear", rows: 1 },
      ],
    })

    // The description is what a screen reader says with the title.
    expect(dialog).toHaveAccessibleDescription(
      /Also deletes the linked rows in public\.lines \(1,000\+ rows\), public\.notes, public\.tags \(none now\)\..*Clears the link in public\.users \(1 row\)\./,
    )
    expect(dialog).not.toHaveTextContent("could not be checked")
  })

  it("says when the linked rows could not be checked", async () => {
    const dialog = await reviewDelete({ linkedUnknown: true })

    expect(dialog).toHaveAccessibleDescription(
      /Linked rows in other tables could not be checked/,
    )
  })

  it("counts the tables that do not fit", async () => {
    const dialog = await reviewDelete({
      linked: Array.from({ length: 14 }, (_, i) => ({
        table: `t${i}`,
        action: "delete",
      })),
    })
    expect(dialog).toHaveTextContent("t10, t11 and 2 more tables.")
  })

  it("has no warning when no other table is changed", async () => {
    const dialog = await reviewDelete({})
    expect(dialog).not.toHaveTextContent(/linked|link in/i)
  })

  it("checks once when the key is pressed twice", async () => {
    let answer: (value: unknown) => void = () => {}
    const user = await show()
    await change(user, 0, 1, "Ana")
    vi.mocked(query.preview).mockReturnValue(
      new Promise((resolve) => (answer = resolve)) as never,
    )
    region().focus()
    await user.keyboard("{Meta>}s{/Meta}{Meta>}s{/Meta}")
    answer(review())

    await screen.findByRole("dialog")
    expect(query.preview).toHaveBeenCalledTimes(1)
  })

  it("does not open when the changes are refused", async () => {
    vi.mocked(query.preview).mockRejectedValue(
      new AppError("VALIDATION", "The value for name is too long."),
    )
    const user = await show()
    await change(user, 0, 1, "Ana")
    await user.click(screen.getByRole("button", { name: /^Review/ }))

    expect(
      await screen.findByText("The value for name is too long."),
    ).toBeVisible()
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})

describe("the keyboard", () => {
  it("Cmd+S reviews only while the results have the focus", async () => {
    const user = await show()
    await user.click(cell(0, 1))
    await user.keyboard("{Meta>}s{/Meta}")
    // Nothing is staged: it saves the query.
    expect(save).toHaveBeenCalledTimes(1)

    await change(user, 0, 1, "Ana")
    screen.getByRole("button", { name: /^Run/ }).focus()
    await user.keyboard("{Meta>}s{/Meta}")
    expect(save).toHaveBeenCalledTimes(2)
    expect(query.preview).not.toHaveBeenCalled()

    region().focus()
    await user.keyboard("{Meta>}s{/Meta}")
    expect(await screen.findByRole("dialog")).toHaveTextContent("Review")
    expect(save).toHaveBeenCalledTimes(2)
  })

  it("Cmd+S in a cell stages it first, and Cmd+Enter applies", async () => {
    vi.mocked(query.apply).mockResolvedValue({ applied: true } as never)
    vi.mocked(query.rerun).mockResolvedValue(result())
    const user = await show()
    await user.dblClick(cell(0, 1))
    await user.keyboard("Ana{Meta>}s{/Meta}")
    await screen.findByRole("dialog")
    expect(vi.mocked(query.preview).mock.calls[0][1]).toMatchObject([
      { row: 0, set: [{ column: 1, value: "Ana" }] },
    ])

    await user.keyboard("{Meta>}{Enter}{/Meta}")

    await waitFor(() => expect(query.apply).toHaveBeenCalledTimes(1))
    expect(query.run).toHaveBeenCalledTimes(1)
  })
})

describe("throwing changes away", () => {
  it("asks before the query runs again", async () => {
    const user = await show()
    await change(user, 0, 1, "Ana")

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent("Discard 1 staged change?")
    await user.click(
      within(dialog).getByRole("button", { name: "Keep editing" }),
    )
    expect(query.run).toHaveBeenCalledTimes(1)
    expect(stagedCount("t1")).toBe(1)

    await user.click(screen.getByRole("button", { name: /^Run/ }))
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Discard",
      }),
    )
    await waitFor(() => expect(query.run).toHaveBeenCalledTimes(2))
    expect(stagedCount("t1")).toBe(0)
  })

  it("asks before the tab closes, then about its transaction", async () => {
    const user = await show()
    await change(user, 0, 1, "Ana")
    useSessionStore.getState().patch("t1", { txStatus: "in_transaction" })

    requestCloseTab("t1")
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Discard",
      }),
    )

    expect(
      await screen.findByText("Close with a transaction open?"),
    ).toBeVisible()
    expect(useTabsStore.getState().tabs).toHaveLength(2)
  })

  it("says so when the result is gone already", async () => {
    vi.mocked(query.hold).mockRejectedValue(new AppError("NOT_FOUND", "gone"))
    const user = await show()

    await change(user, 0, 1, "Ana")

    expect(await screen.findByText("The change was not kept")).toBeVisible()
    expect(stagedCount("t1")).toBe(0)
  })

  it("lets another tab run without asking", async () => {
    const user = await show()
    await change(user, 0, 1, "Ana")

    await runTab("t2", "conn-1", "select 1")

    expect(query.run).toHaveBeenCalledTimes(2)
    expect(useStagedStore.getState().asking).toBeNull()
  })
})
