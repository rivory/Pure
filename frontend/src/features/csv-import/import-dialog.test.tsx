import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  AppError,
  connections,
  csvImport,
  jobEvents,
  query,
  schema,
  type CsvProgress,
  type CsvTable,
  type JobHandlers,
  type QueryResult,
} from "@/api"
import { findById, useCommandRegistry } from "@/app/commands/registry"
import { useConnectionStore } from "@/features/connections/store"
import { browseTable } from "@/features/schema/schema-tree"
import { emptyRun, useSessionStore } from "@/features/sql/session-store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeConnection, makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { ImportDialog } from "./import-dialog"
import { useImportStore } from "./import-store"

vi.mock("sonner")
vi.mock("@/features/schema/schema-tree", () => ({ browseTable: vi.fn() }))
vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  jobEvents: vi.fn(),
  query: { newRunId: vi.fn() },
  schema: { getSnapshot: vi.fn() },
  connections: { list: vi.fn() },
  csvImport: {
    chooseFile: vi.fn(),
    preview: vi.fn(),
    table: vi.fn(),
    start: vi.fn(),
    cancel: vi.fn(),
  },
}))

const options = {
  separator: ",",
  encoding: "utf-8",
  header: true,
  null: "unquoted",
} as const
const file = { token: "t1", name: "orders.csv", size: 2048, options }

const ordersTable = (over: Partial<CsvTable> = {}): CsvTable => ({
  columns: [
    { name: "id", type: "integer", required: true, sequence: true },
    { name: "total", type: "numeric", required: true, sequence: false },
    { name: "note", type: "text", required: false, sequence: false },
  ],
  triggers: [],
  ...over,
})

// What the store listens to, for the test to send events with.
let job: JobHandlers<CsvProgress>
const stop = vi.fn()

const run = () =>
  act(async () => {
    findById(useCommandRegistry.getState().commands, "table.importCsv")?.run()
  })

// The tab on screen shows the structure of public.orders, unless told otherwise.
async function show({ tab = true } = {}) {
  if (tab) {
    useTabsStore.getState().openTable({
      connectionId: "uuid-1",
      database: "",
      schema: "public",
      table: "orders",
    })
  }
  const view = renderWithProviders(<ImportDialog />)
  await run()
  return { user: userEvent.setup(), ...view }
}

const button = (name: string | RegExp) => screen.getByRole("button", { name })
const goesInto = (name: string) =>
  screen.findByRole("combobox", { name: `${name} goes into` })

async function begin(tab = true) {
  const view = await show({ tab })
  await waitFor(() => expect(button("Import")).toBeEnabled())
  await view.user.click(button("Import"))
  return view
}

const progress: CsvProgress = {
  rows: 300,
  bytes: 512,
  total: 2048,
  finishing: false,
  leftOut: 0,
}

beforeEach(() => {
  vi.resetAllMocks()
  useImportStore.setState(useImportStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useSessionStore.setState({ runs: {} })
  vi.mocked(query.newRunId).mockReturnValue("job-1")
  vi.mocked(connections.list).mockResolvedValue([makeConnection()])
  vi.mocked(schema.getSnapshot).mockResolvedValue(
    makeSnapshot([
      {
        name: "public",
        tables: [
          { name: "orders" },
          { name: "order_totals", kind: "view" },
          { name: "users" },
        ],
      },
    ]),
  )
  vi.mocked(csvImport.chooseFile).mockResolvedValue(file)
  vi.mocked(csvImport.preview).mockResolvedValue({
    columns: ["ID", "Total", "extra"],
    rows: [
      ["1", "9.5", null],
      ["2", "3", ""],
    ],
  })
  vi.mocked(csvImport.table).mockResolvedValue(ordersTable())
  vi.mocked(csvImport.start).mockResolvedValue()
  vi.mocked(jobEvents).mockImplementation((_id, handlers) => {
    job = handlers as JobHandlers<CsvProgress>
    return stop
  })
  // The snapshot of another connection than the active one needs no activation.
  useConnectionStore.setState({ activeKey: "other" })
})

describe("the form", () => {
  it("opens with the file, the table of the tab and the columns matched", async () => {
    const { user } = await show()

    expect(await goesInto("ID")).toHaveValue("id")
    expect(await goesInto("Total")).toHaveValue("total")
    expect(await goesInto("extra")).toHaveValue("")
    expect(screen.getByRole("combobox", { name: "Import into" })).toHaveValue(
      "public.orders",
    )
    // NULL and the empty text are not shown alike.
    expect(screen.getByRole("cell", { name: "NULL" })).toBeInTheDocument()
    expect(screen.getByRole("cell", { name: "''" })).toBeInTheDocument()
    expect(screen.getByText(/The numbers of id come/)).toBeInTheDocument()
    expect(
      screen.getByText("Left to their default or NULL: note."),
    ).toBeInTheDocument()

    await user.selectOptions(await goesInto("extra"), "note")
    await user.click(button("Import"))

    expect(csvImport.start).toHaveBeenCalledWith("job-1", "t1", {
      target: {
        connectionUuid: "uuid-1",
        database: "",
        schema: "public",
        table: "orders",
      },
      options,
      columns: ["id", "total", "note"],
      confirmed: false,
    })
    // It listens before the import is begun.
    expect(vi.mocked(jobEvents).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(csvImport.start).mock.invocationCallOrder[0],
    )
  })

  it("does not open when no file is chosen, and says why a file is refused", async () => {
    vi.mocked(csvImport.chooseFile).mockResolvedValueOnce(null)
    await show()
    expect(screen.queryByRole("dialog")).toBeNull()

    vi.mocked(csvImport.chooseFile).mockRejectedValueOnce(
      new AppError("VALIDATION", "This file is empty."),
    )
    await run()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(toast.error).toHaveBeenCalledWith(
      "This file cannot be imported",
      expect.objectContaining({ description: "This file is empty." }),
    )
  })

  it("starts with the table a query reads", async () => {
    useTabsStore.setState({
      tabs: [
        {
          kind: "query",
          id: "1",
          title: "Query 1",
          queryText: "",
          database: "",
          connectionId: "uuid-1",
        },
      ],
      activeTabId: "1",
    })
    const result = {
      statements: [{ set: { columns: [{ tableOid: 3 }, { tableOid: 3 }] } }],
    } as unknown as QueryResult
    useSessionStore.setState({ runs: { "1": { ...emptyRun, result } } })
    await show({ tab: false })

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Import into" })).toHaveValue(
        "public.users",
      ),
    )
  })

  it("finds a table by its name, without the views", async () => {
    const { user } = await show()
    const field = screen.getByRole("combobox", { name: "Import into" })
    await waitFor(() => expect(field).toHaveValue("public.orders"))
    await user.click(field)
    expect(
      screen.getByRole("listbox").querySelectorAll("[role=option]"),
    ).toHaveLength(2)

    // The first Escape is for the list.
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("listbox")).toBeNull()
    expect(screen.getByRole("dialog")).toBeInTheDocument()

    await user.type(field, "{ArrowDown}use{Enter}")
    expect(field).toHaveValue("public.users")
    await waitFor(() =>
      expect(csvImport.table).toHaveBeenLastCalledWith(
        expect.objectContaining({ table: "users" }),
      ),
    )
  })

  it("reads the file again with other options, and matches again", async () => {
    const { user } = await show()
    await user.selectOptions(await goesInto("ID"), "")
    vi.mocked(csvImport.preview).mockResolvedValue({
      columns: ["Column 1"],
      rows: [["1,9.5,"]],
    })
    await user.click(
      screen.getByLabelText("The first line has the column names"),
    )
    await user.selectOptions(screen.getByLabelText("Separator"), "Tab")

    await waitFor(() =>
      expect(csvImport.preview).toHaveBeenLastCalledWith("t1", {
        ...options,
        header: false,
        separator: "\t",
      }),
    )
    // Without names the columns go by position.
    expect(await goesInto("Column 1")).toHaveValue("id")
  })

  it("does not start without a required column, unless a trigger can add it", async () => {
    const { user, unmount } = await show()
    await user.selectOptions(await goesInto("Total"), "")
    expect(
      screen.getByText(
        "The table needs a value for total, which the file does not give.",
      ),
    ).toBeInTheDocument()
    expect(button("Import")).toBeDisabled()
    unmount()

    useImportStore.setState(useImportStore.getInitialState(), true)
    vi.mocked(csvImport.table).mockResolvedValue(
      ordersTable({ triggers: ["fill"] }),
    )
    const again = await show()
    await again.user.selectOptions(await goesInto("Total"), "")
    expect(
      screen.getByText("The table has triggers that run on each insert: fill."),
    ).toBeInTheDocument()
    expect(button("Import")).toBeEnabled()
  })

  it.each([
    ["a table that is refused", { refusal: "This is a view." }, {}],
    ["a line that cannot be read", {}, { problem: "Line 3 has 1 value." }],
  ])("does not start with %s, and says why", async (_, table, preview) => {
    vi.mocked(csvImport.table).mockResolvedValue(ordersTable(table))
    vi.mocked(csvImport.preview).mockResolvedValue({
      columns: ["id", "total"],
      rows: [["1", "2"]],
      ...preview,
    })
    await show()
    expect(
      await screen.findByText(/This is a view\.|Line 3 has 1 value\./),
    ).toBeInTheDocument()
    expect(button("Import")).toBeDisabled()
  })
})

describe("an import going on", () => {
  it("shows how far it is, hides, comes back and ends with the table", async () => {
    const { user } = await begin()
    act(() => job.onProgress?.(progress))
    const bar = await screen.findByRole("progressbar")
    expect(bar).toHaveAttribute("aria-valuenow", "25")
    expect(
      screen.getByText(/300 rows, 512 B of 2\.0 KB \(25%\)\./),
    ).toBeInTheDocument()

    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(csvImport.cancel).not.toHaveBeenCalled()
    await run()
    expect(csvImport.chooseFile).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole("progressbar")).toBeInTheDocument()

    act(() =>
      job.onProgress?.({
        ...progress,
        rows: 1200,
        finishing: true,
        leftOut: 1,
      }),
    )
    act(() => job.onDone?.(null))
    expect(
      await screen.findByText("1,200 rows added to public.orders."),
    ).toBeInTheDocument()
    expect(screen.getByText(/1 row of the file was not added/)).toBeVisible()
    await user.click(button("Show the table"))
    expect(browseTable).toHaveBeenCalledWith("uuid-1", "", "public", "orders")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    // The next one starts anew.
    await run()
    expect(csvImport.chooseFile).toHaveBeenCalledTimes(2)
    expect(await goesInto("ID")).toBeInTheDocument()
  })

  it("says in a message how a hidden import ended, and keeps a failure", async () => {
    const { user } = await begin()
    await user.click(await screen.findByRole("button", { name: "Hide" }))
    act(() => job.onError?.(new AppError("VALIDATION", "Line 3: no.")))
    expect(toast.error).toHaveBeenCalledWith(
      "The import failed",
      expect.objectContaining({ description: "Line 3: no." }),
    )

    await run()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Line 3: no.Nothing was written.",
    )
    // The form is as it was.
    await user.click(button("Back to the form"))
    expect(await goesInto("ID")).toHaveValue("id")
    expect(csvImport.chooseFile).toHaveBeenCalledTimes(1)
  })

  it("does not say that nothing was written when the connection was lost", async () => {
    await begin()
    act(() => job.onError?.(new AppError("CONN_REFUSED", "May be saved.")))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^May be saved\.$/,
    )
  })

  it("cancels, and goes back to the form", async () => {
    vi.mocked(csvImport.cancel).mockResolvedValue()
    const { user } = await begin()
    await user.click(
      await screen.findByRole("button", { name: "Cancel import" }),
    )
    expect(csvImport.cancel).toHaveBeenCalledWith("job-1")
    expect(button("Cancelling…")).toBeDisabled()

    act(() => job.onError?.(new AppError("CANCELLED", "cancelled")))
    expect(toast.info).toHaveBeenCalledWith(
      "Import cancelled. Nothing was written.",
      expect.anything(),
    )
    expect(await goesInto("ID")).toBeInTheDocument()
    expect(stop).toHaveBeenCalled()
  })

  it("asks before it writes to production", async () => {
    const { user } = await begin()
    const ask = () =>
      act(() =>
        job.onError?.(
          new AppError("CONFIRM_PRODUCTION", "ask", {
            detail: "COPY orders FROM STDIN",
          }),
        ),
      )
    ask()
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "COPY orders FROM STDIN",
    )
    await user.click(button("Cancel"))
    await waitFor(() => expect(button("Import")).toBeEnabled())
    expect(csvImport.start).toHaveBeenCalledTimes(1)

    await user.click(button("Import"))
    ask()
    await user.click(await screen.findByRole("button", { name: "Run anyway" }))
    expect(csvImport.start).toHaveBeenLastCalledWith(
      "job-1",
      "t1",
      expect.objectContaining({
        confirmed: true,
        columns: ["id", "total", ""],
      }),
    )
  })

  it("says why it could not begin", async () => {
    vi.mocked(csvImport.start).mockRejectedValue(
      new AppError("NOT_FOUND", "Choose the file again."),
    )
    await begin()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose the file again.",
    )
  })
})
