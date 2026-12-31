import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppError, connections, jobEvents, query } from "@/api"
import { makeConnection } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { QueryTabs } from "./query-tabs"
import { useExportStore } from "./results/export-store"
import { stagedCount, useStagedStore } from "./results/staged-store"
import { explainTab, runTab } from "./run-controller"
import { useSessionStore } from "./session-store"
import { useTabsStore } from "./tabs-store"

// Changes staged on a result, when the tab is asked for a plan or an export.

vi.mock("sonner")
vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  connections: { list: vi.fn() },
  jobEvents: vi.fn(),
  query: {
    openSession: vi.fn(),
    run: vi.fn(),
    rerun: vi.fn(),
    explain: vi.fn(),
    cancel: vi.fn(),
    newRunId: vi.fn(),
    statements: vi.fn(),
    hold: vi.fn(),
    preview: vi.fn(),
    apply: vi.fn(),
    exportResult: vi.fn(),
    exportPreview: vi.fn(),
  },
}))

const can = { attnum: 1, key: false, editable: true, notNull: false }

const result = (id: string, name: string) =>
  ({
    statements: [
      {
        index: 0,
        start: 0,
        end: 8,
        command: "SELECT",
        rowsAffected: 0,
        durationMs: 14,
        set: {
          id,
          columns: [
            { name: "id", typeName: "int4", typeOid: 23, tableOid: 1 },
            { name: "name", typeName: "text", typeOid: 25, tableOid: 1 },
          ],
          rows: [[1, name]],
          rowCount: 1,
          truncated: true,
          rerunnable: true,
          edit: { table: "public.t", canDelete: true, columns: [can, can] },
        },
      },
    ],
    skipped: 0,
    txStatus: "idle",
    txStatements: 0,
    txStartedAt: 0,
    durationMs: 14,
    schemaChanged: false,
  }) as never

const plan = {
  nodes: [],
  analyzed: false,
  planningMs: 0,
  executionMs: 0,
  triggerMs: 0,
  json: "[]",
} as never

const review = {
  tables: [{ table: "public.t", updates: 1, deletes: 0 }],
  changes: [
    {
      index: 0,
      kind: "update",
      table: "public.t",
      key: [{ column: "id", before: "1" }],
      cells: [{ column: "name", before: "Hana", after: "Ana" }],
    },
  ],
  sql: "UPDATE public.t",
} as never

const statement = { sql: "select * from t", before: "" }
const explain = () => act(() => explainTab("t1", "conn-1", statement))
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const planButton = () => screen.queryByRole("button", { name: "Copy JSON" })

// The rows of a run, with one change staged.
async function showStaged() {
  renderWithProviders(
    <QueryTabs selectedConnection={makeConnection({ uuid: "conn-1" })} />,
  )
  await act(() => runTab("t1", "conn-1", statement.sql))
  act(() =>
    useStagedStore
      .getState()
      .stageCell(
        { tabId: "t1", setId: "set-1", row: 0, column: 1 },
        "Ana",
        "Hana",
      ),
  )
  expect(screen.getByText("1 change staged")).toBeInTheDocument()
}

beforeEach(() => {
  vi.resetAllMocks()
  useExportStore.setState(useExportStore.getInitialState(), true)
  useStagedStore.setState(useStagedStore.getInitialState(), true)
  useSessionStore.setState({ runs: {} })
  useTabsStore.setState({
    tabs: [
      {
        kind: "query",
        id: "t1",
        title: "Query 1",
        queryText: statement.sql,
        database: "",
      },
    ],
    activeTabId: "t1",
  })
  let id = 0
  vi.mocked(query.newRunId).mockImplementation(() => `run-${++id}`)
  vi.mocked(connections.list).mockResolvedValue([])
  vi.mocked(jobEvents).mockReturnValue(() => undefined)
  vi.mocked(query.openSession).mockResolvedValue("s1")
  vi.mocked(query.hold).mockResolvedValue(undefined)
  vi.mocked(query.run).mockResolvedValue(result("set-1", "Hana"))
  vi.mocked(query.explain).mockResolvedValue(plan)
  vi.mocked(query.exportPreview).mockResolvedValue("id,name\n")
  vi.mocked(query.exportResult).mockResolvedValue("/tmp/q.csv")
  vi.mocked(query.preview).mockResolvedValue(review)
})

describe("a plan", () => {
  it("leaves the staged changes, and their bar in sight", async () => {
    await showStaged()
    await explain()

    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(planButton()).toBeInTheDocument()
    expect(screen.queryByRole("table")).toBeNull()
    expect(screen.getByText("1 change staged")).toBeInTheDocument()

    await userEvent.setup().click(button("Rows"))
    expect(screen.getByText("Ana")).toBeInTheDocument()
    expect(stagedCount("t1")).toBe(1)
  })

  it("gives way to the new rows once the changes are applied over it", async () => {
    vi.mocked(query.apply).mockResolvedValue({
      applied: true,
      updated: 1,
      deleted: 0,
      durationMs: 1,
    } as never)
    vi.mocked(query.rerun).mockResolvedValue(result("set-2", "Ana"))
    await showStaged()
    await explain()

    // The key on the bar works here too.
    fireEvent.keyDown(planButton() as HTMLElement, { key: "s", ctrlKey: true })
    const dialog = await screen.findByRole("dialog")
    await userEvent
      .setup()
      .click(within(dialog).getByRole("button", { name: /^Apply/ }))

    await waitFor(() => expect(planButton()).toBeNull())
    expect(screen.getByText("Ana")).toBeInTheDocument()
    expect(stagedCount("t1")).toBe(0)
  })

  it("that loses the connection drops the changes, and says so", async () => {
    await showStaged()
    vi.mocked(query.explain).mockRejectedValue(
      new AppError("CONN_REFUSED", "gone"),
    )
    await explain()

    expect(stagedCount("t1")).toBe(0)
    expect(toast.info).toHaveBeenCalledWith(
      "1 staged change was dropped",
      expect.anything(),
    )
  })
})

describe("an export", () => {
  it("says that the staged changes are not in the file, and keeps them", async () => {
    await showStaged()
    const user = userEvent.setup()
    await user.click(button("Export"))
    expect(
      screen.getByText(/^1 staged change is not in the file/),
    ).toBeInTheDocument()
    await user.click(button("Save to file…"))

    await waitFor(() => expect(useExportStore.getState().job).not.toBeNull())
    expect(stagedCount("t1")).toBe(1)
  })

  it("of all the rows stops a run before it asks to discard", async () => {
    await showStaged()
    const user = userEvent.setup()
    await user.click(button("Export"))
    await user.click(screen.getByLabelText(/^All rows/))
    await user.click(button("Save to file…"))
    await waitFor(() => expect(useExportStore.getState().job).not.toBeNull())

    await act(() => runTab("t1", "conn-1", statement.sql))
    expect(useStagedStore.getState().asking).toBeNull()
    expect(query.run).toHaveBeenCalledTimes(1)
    expect(toast.info).toHaveBeenCalledWith(
      "Exporting all rows",
      expect.objectContaining({
        description: "This tab is busy until it ends.",
      }),
    )
    expect(stagedCount("t1")).toBe(1)
  })

  it("that has the session refuses a plan, and the changes stay", async () => {
    await showStaged()
    vi.mocked(query.explain).mockRejectedValue(
      new AppError("BUSY", "for an export"),
    )
    await explain()

    expect(screen.getByText(/for an export/)).toBeInTheDocument()
    expect(screen.getByText("1 change staged")).toBeInTheDocument()
  })
})
