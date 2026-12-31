import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  AppError,
  jobEvents,
  query,
  type ExportProgress,
  type JobHandlers,
  type ResultSet,
} from "@/api"
import { useShortcuts } from "@/app/use-shortcuts"
import { renderWithProviders } from "@/test/render"
import { emptyRun, useSessionStore, type TabRun } from "../session-store"
import { useTabsStore } from "../tabs-store"
import { ExportButton } from "./export-dialog"
import { ExportProgressDialog } from "./export-progress"
import { useExportStore } from "./export-store"
import { only } from "./selection"

vi.mock("sonner")
vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  jobEvents: vi.fn(),
  query: {
    newRunId: vi.fn(),
    exportResult: vi.fn(),
    exportPreview: vi.fn(),
    cancel: vi.fn(),
  },
}))

const resultSet = (over: Partial<ResultSet> = {}) =>
  ({
    id: "set-1",
    columns: [{ name: "id", typeOid: 0, tableOid: 0, typeName: "int4" }],
    rows: [[1]],
    rowCount: 1200,
    truncated: false,
    rerunnable: false,
    ...over,
  }) as ResultSet

const cutShort = { truncated: true, rerunnable: true, rowCount: 50000 }

// What the store listens to, for the test to send events with.
let job: JobHandlers<ExportProgress>
const stop = vi.fn()

function App({ set, pane = true }: { set: ResultSet; pane?: boolean }) {
  useShortcuts()
  return (
    <>
      {pane && <ExportButton tabId="1" set={set} />}
      <ExportProgressDialog />
    </>
  )
}

function show(set = resultSet(), run: Partial<TabRun> = {}) {
  useSessionStore.setState({
    runs: { "1": { ...emptyRun, sessionId: "s1", ...run } },
  })
  const view = renderWithProviders(<App set={set} />)
  return { user: userEvent.setup(), ...view }
}

const button = (name: string | RegExp) => screen.getByRole("button", { name })

beforeEach(() => {
  vi.resetAllMocks()
  useExportStore.setState(useExportStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  vi.mocked(query.newRunId).mockReturnValue("job-1")
  vi.mocked(query.exportPreview).mockResolvedValue("id\n1\n")
  vi.mocked(query.exportResult).mockResolvedValue("/Users/x/Downloads/q.csv")
  vi.mocked(jobEvents).mockImplementation((_id, handlers) => {
    job = handlers as JobHandlers<ExportProgress>
    return stop
  })
})

describe("the export dialog", () => {
  it("previews and sends what was chosen", async () => {
    const { user } = show()
    await user.click(button("Export"))

    expect(
      screen.getByRole("heading", { name: "Export 1,200 rows" }),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByLabelText("Preview")).toHaveTextContent("id 1"),
    )
    // Nothing to choose between, and the result is whole.
    expect(screen.queryByRole("radio")).toBeNull()

    await user.click(screen.getByLabelText("Include column names"))
    await user.selectOptions(screen.getByLabelText("Write NULL as"), "word")
    await waitFor(() =>
      expect(query.exportPreview).toHaveBeenLastCalledWith(
        expect.objectContaining({ header: false, nullWord: true }),
      ),
    )
    await user.click(button("JSON"))
    // They are for CSV only.
    expect(screen.queryByLabelText("Write NULL as")).toBeNull()
    await user.click(button("Save to file…"))

    expect(query.exportResult).toHaveBeenCalledWith(
      "job-1",
      {
        resultId: "set-1",
        format: "json",
        table: "",
        column: -1,
        desc: false,
        spans: [],
        allRows: false,
        header: false,
        nullWord: true,
      },
      "Query 1",
    )
    // It listens before the file is begun.
    expect(vi.mocked(jobEvents).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(query.exportResult).mock.invocationCallOrder[0],
    )
  })

  it("exports the rows selected, in the order on screen", async () => {
    const { user } = show(resultSet(), {
      selection: { "set-1": only(3) },
      sort: { "set-1": { column: 0, desc: true } },
    })
    await user.click(button("Export"))

    expect(
      screen.getByRole("heading", { name: "Export 1 row" }),
    ).toBeInTheDocument()
    await user.click(button("Save to file…"))

    expect(query.exportResult).toHaveBeenCalledWith(
      "job-1",
      expect.objectContaining({
        spans: [{ from: 3, to: 3 }],
        column: 0,
        desc: true,
      }),
      "Query 1",
    )
  })

  it("offers all the rows of a truncated result, and starts on those loaded", async () => {
    const { user } = show(resultSet(cutShort))
    await user.click(button("Export"))

    expect(screen.getByLabelText("The 50,000 rows loaded")).toBeChecked()
    await user.click(
      screen.getByLabelText("All rows (runs the query again, read-only)"),
    )
    await user.click(button("Save to file…"))

    expect(query.exportResult).toHaveBeenCalledWith(
      "job-1",
      expect.objectContaining({ allRows: true }),
      "Query 1",
    )
  })

  it.each([
    ["a transaction is open", cutShort, { txStatus: "in_transaction" }],
    ["the query can write", { ...cutShort, rerunnable: false }, {}],
    ["the session is gone", cutShort, { sessionId: null }],
  ])("does not offer them when %s, and says so", async (_, set, run) => {
    const { user } = show(resultSet(set), run as Partial<TabRun>)
    await user.click(button("Export"))

    expect(screen.queryByLabelText(/^All rows/)).toBeNull()
    expect(
      screen.getByText(/The query has more rows than were loaded/),
    ).toBeInTheDocument()
  })

  it("stays open, with its choices, when the save dialog is dismissed", async () => {
    vi.mocked(query.exportResult).mockResolvedValue("")
    const { user } = show()
    await user.click(button("Export"))
    await user.click(button("SQL inserts"))
    await user.click(button("Save to file…"))

    await waitFor(() => expect(stop).toHaveBeenCalled())
    expect(button("SQL inserts")).toHaveAttribute("aria-pressed", "true")
    expect(button("Save to file…")).toBeEnabled()
    expect(useExportStore.getState().job).toBeNull()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("cannot export a result that was discarded", async () => {
    vi.mocked(query.exportPreview).mockRejectedValue(
      new AppError("NOT_FOUND", "That result was discarded."),
    )
    const { user } = show()
    await user.click(button("Export"))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That result was discarded.",
    )
    expect(button("Save to file…")).toBeDisabled()
  })
})

describe("an export going on", () => {
  const progress = { rows: 300, total: 1200, bytes: 2048, cut: 0 }

  async function begin(set = resultSet(), all = false) {
    const view = show(set)
    await view.user.click(button("Export"))
    if (all) await view.user.click(screen.getByLabelText(/^All rows/))
    await view.user.click(button("Save to file…"))
    await waitFor(() => expect(useExportStore.getState().job).not.toBeNull())
    return view
  }

  it("shows how far it is, hides, and comes back with its key", async () => {
    const { user, rerender } = await begin()
    act(() => job.onProgress?.(progress))

    const bar = await screen.findByRole("progressbar")
    expect(bar).toHaveAttribute("aria-valuenow", "25")
    expect(screen.getByText("Writing q.csv to Downloads.")).toBeInTheDocument()
    expect(
      screen.getByText(
        "300 of 1,200 rows, 2.0 KB. You can keep working while it writes.",
      ),
    ).toBeInTheDocument()

    await user.click(button("Hide"))
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull())
    expect(query.cancel).not.toHaveBeenCalled()
    // A second export waits: the button shows the first.
    await user.click(button("Exporting…"))
    expect(await screen.findByRole("progressbar")).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull())

    // The pane of the tab is gone; the export is not.
    rerender(<App set={resultSet()} pane={false} />)
    await user.keyboard("{Meta>}e{/Meta}")
    expect(await screen.findByRole("progressbar")).toBeInTheDocument()

    act(() => job.onProgress?.({ ...progress, rows: 1200, cut: 2 }))
    act(() => job.onDone?.(null))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Exported 1,200 rows to q.csv.",
        expect.anything(),
      ),
    )
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("2 binary values were too long"),
      expect.anything(),
    )
    expect(useExportStore.getState().job).toBeNull()
  })

  it("has no percentage when the query runs again, and says the tab is busy", async () => {
    await begin(resultSet(cutShort), true)
    act(() => job.onProgress?.({ ...progress, total: 0 }))

    const bar = await screen.findByRole("progressbar")
    expect(bar).not.toHaveAttribute("aria-valuenow")
    expect(
      screen.getByText("300 rows, 2.0 KB. This tab is busy until it ends."),
    ).toBeInTheDocument()
  })

  it("cancels, and says the partial file was deleted", async () => {
    vi.mocked(query.cancel).mockResolvedValue()
    const { user } = await begin()
    await user.click(
      await screen.findByRole("button", { name: "Cancel export" }),
    )

    expect(query.cancel).toHaveBeenCalledWith("job-1")
    expect(button("Cancelling…")).toBeDisabled()
    act(() => job.onError?.(new AppError("CANCELLED", "cancelled")))
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        "Export cancelled. The partial file was deleted.",
        expect.anything(),
      ),
    )
    expect(toast.error).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalled()
  })

  it("says why it failed", async () => {
    await begin()
    act(() => job.onError?.(new AppError("INTERNAL", "disk full")))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The result could not be exported",
        expect.objectContaining({ description: "disk full" }),
      ),
    )
  })

  it("may end before the path is back", async () => {
    vi.mocked(query.exportResult).mockImplementation(async () => {
      job.onProgress?.({ ...progress, rows: 1200 })
      job.onDone?.(null)
      return "C:\\Users\\x\\q.csv"
    })
    const { user } = show()
    await user.click(button("Export"))
    await user.click(button("Save to file…"))

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Exported 1,200 rows to q.csv.",
        expect.anything(),
      ),
    )
    expect(useExportStore.getState().job).toBeNull()
    expect(screen.queryByRole("progressbar")).toBeNull()
    await waitFor(() => expect(button("Export")).toBeInTheDocument())
  })
})
