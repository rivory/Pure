import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  AppError,
  connections,
  dump,
  jobEvents,
  query,
  schema,
  type DumpProgress,
  type DumpTools,
  type JobHandlers,
  type Relation,
} from "@/api"
import { runMenuCommand } from "@/app/use-app-menu"
import { connectionKey } from "@/features/connections/connection-key"
import { useConnectionStore } from "@/features/connections/store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { makeConnection, makeSnapshot } from "@/test/fixtures"
import { renderWithProviders } from "@/test/render"
import { useDumpStore } from "./dump-store"
import { DumpWindow } from "./dump-window"

vi.mock("sonner")
vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  jobEvents: vi.fn(),
  connections: { list: vi.fn() },
  schema: { getSnapshot: vi.fn() },
  query: { newRunId: vi.fn(), cancel: vi.fn() },
  dump: { findTools: vi.fn(), choosePgDump: vi.fn(), startDump: vi.fn() },
}))

const good = { path: "/opt/libpq/bin/pg_dump", version: "17.2", major: 17 }
const old = { path: "/usr/local/bin/pg_dump", version: "14.16", major: 14 }
const tools = (over: Partial<DumpTools> = {}) =>
  ({
    server: "17.2",
    needed: 17,
    systemRoots: false,
    safeFrom: "",
    tool: good,
    found: [good, old],
    install: "",
    ...over,
  }) as DumpTools

const relation = (name: string, over: Partial<Relation> = {}) =>
  ({ name, kind: "table", columns: [], ...over }) as Relation

const shop = makeConnection({ name: "Shop", database: "shop" })
const key = connectionKey(shop)

// What the store listens to, for the test to send events with.
let job: JobHandlers<DumpProgress>
const stop = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  useDumpStore.setState(useDumpStore.getInitialState(), true)
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useConnectionStore.setState(
    {
      ...useConnectionStore.getInitialState(),
      activeKey: key,
      activatedKey: key,
    },
    true,
  )
  vi.mocked(connections.list).mockResolvedValue([shop])
  const base = makeSnapshot()
  vi.mocked(schema.getSnapshot).mockResolvedValue({
    ...base,
    schemas: [
      {
        name: "pg_catalog",
        system: true,
        relations: [relation("pg_class")],
        objects: [],
      },
      {
        name: "public",
        system: false,
        relations: [
          relation("orders"),
          relation("events", { kind: "partitioned" }),
          relation("events_2026", { parent: "events", parentSchema: "public" }),
          relation("totals", { kind: "view" }),
        ],
        objects: [],
      },
      {
        name: "audit",
        system: false,
        relations: [relation("log")],
        objects: [],
      },
    ],
  } as unknown as typeof base)
  vi.mocked(query.newRunId).mockReturnValue("job-1")
  vi.mocked(dump.findTools).mockResolvedValue(tools())
  vi.mocked(dump.startDump).mockResolvedValue({
    path: "/Users/x/Backups/shop.sql",
    restore: "psql --file=/Users/x/Backups/shop.sql",
  })
  vi.mocked(jobEvents).mockImplementation((_id, handlers) => {
    job = handlers as JobHandlers<DumpProgress>
    return stop
  })
})

// Opens the window as the menu bar does.
async function show() {
  const user = userEvent.setup()
  renderWithProviders(<DumpWindow />)
  act(() => runMenuCommand("database.dump"))
  await screen.findByRole("dialog")
  return user
}

const button = (name: string | RegExp) => screen.getByRole("button", { name })

async function start() {
  const user = await show()
  await screen.findByText("pg_dump 17.2")
  await user.click(button("Save to file…"))
  await screen.findByRole("heading", { name: "Dumping shop" })
  return user
}

const progress = (over: Partial<DumpProgress> = {}) => ({
  table: "public.orders",
  tables: 3,
  bytes: 2048,
  warnings: "",
  ...over,
})

describe("choosing", () => {
  it("dumps the whole database as SQL unless told otherwise", async () => {
    await start()

    expect(dump.findTools).toHaveBeenCalledWith(key, "")
    expect(dump.startDump).toHaveBeenCalledWith("job-1", {
      connUuid: key,
      database: "",
      scope: "database",
      schemas: [],
      tables: [],
      content: "all",
      format: "plain",
    })
    // It listens before the file is begun.
    expect(vi.mocked(jobEvents).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(dump.startDump).mock.invocationCallOrder[0],
    )
  })

  it("sends the tables chosen, and says what is left out", async () => {
    const user = await show()
    await screen.findByText("pg_dump 17.2")
    await user.click(button("Some tables"))
    expect(screen.getByText(/linked tables they need are not/)).toBeVisible()
    expect(button("Save to file…")).toBeDisabled()

    // Neither the views, the partitions nor the system tables are there.
    const list = await screen.findByRole("group", { name: "Filter tables" })
    await within(list).findByLabelText("public.orders")
    expect(within(list).getAllByRole("checkbox")).toHaveLength(3)
    expect(within(list).getByText("1 partition")).toBeVisible()

    await user.type(
      screen.getByRole("textbox", { name: "Filter tables" }),
      "PUBLIC.{Enter}",
    )
    expect(dump.startDump).not.toHaveBeenCalled()
    await user.click(button("Select all"))
    await user.click(within(list).getByLabelText("public.orders"))
    expect(screen.getByText("1 selected")).toBeVisible()

    await user.click(button("Data only"))
    await user.click(button("Archive"))
    await user.click(button("Save to file…"))
    expect(dump.startDump).toHaveBeenCalledWith(
      "job-1",
      expect.objectContaining({
        scope: "tables",
        tables: [{ schema: "public", name: "events" }],
        content: "data",
        format: "custom",
      }),
    )
  })

  it("sends the schemas chosen", async () => {
    const user = await show()
    await screen.findByText("pg_dump 17.2")
    await user.click(button("Some schemas"))
    await user.click(await screen.findByLabelText(/audit/))
    await user.click(button("Save to file…"))
    expect(dump.startDump).toHaveBeenCalledWith(
      "job-1",
      expect.objectContaining({ scope: "schemas", schemas: ["audit"] }),
    )
  })

  it("stays when the save dialog is closed, and says why a dump cannot begin", async () => {
    vi.mocked(dump.startDump).mockResolvedValueOnce({ path: "", restore: "" })
    const user = await show()
    await screen.findByText("pg_dump 17.2")
    await user.click(button("Save to file…"))
    await waitFor(() => expect(button("Save to file…")).toBeEnabled())
    expect(stop).toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()

    vi.mocked(dump.startDump).mockRejectedValueOnce(
      new AppError("VALIDATION", "No."),
    )
    await user.click(button("Save to file…"))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The dump could not be started",
        expect.objectContaining({ description: "No." }),
      ),
    )
    expect(button("Save to file…")).toBeEnabled()
  })
})

describe("without a pg_dump that can do it", () => {
  it("says which one is needed and how to get it, and looks again", async () => {
    vi.mocked(dump.findTools).mockResolvedValueOnce(
      tools({ tool: undefined, found: [old], install: "brew install libpq" }),
    )
    const user = await show()

    await screen.findByText("pg_dump 17 or newer is needed")
    expect(
      screen.getByText(/newest pg_dump on this computer is 14\.16/),
    ).toBeVisible()
    expect(screen.getByText("brew install libpq")).toBeVisible()
    expect(screen.queryByText("Save to file…")).toBeNull()

    await user.click(button("Check again"))
    await screen.findByText("pg_dump 17.2")
  })

  it("says that there is none", async () => {
    vi.mocked(dump.findTools).mockResolvedValue(
      tools({ tool: undefined, found: [] }),
    )
    await show()
    await screen.findByText(/It is not on this computer/)
    expect(screen.getByText(/from postgresql\.org/)).toBeVisible()
  })

  it("explains the version that the certificate asks for", async () => {
    vi.mocked(dump.findTools).mockResolvedValue(
      tools({
        tool: undefined,
        found: [old],
        needed: 16,
        systemRoots: true,
        server: "14.9",
      }),
    )
    await show()
    await screen.findByText("pg_dump 16 or newer is needed")
    expect(screen.getByText(/certificates of the system/)).toBeVisible()
  })

  it("uses the one chosen, and says when it is too old", async () => {
    vi.mocked(dump.findTools).mockResolvedValueOnce(
      tools({ tool: undefined, found: [old] }),
    )
    vi.mocked(dump.choosePgDump).mockResolvedValueOnce(null)
    const user = await show()
    await user.click(await screen.findByRole("button", { name: "Choose…" }))
    expect(dump.findTools).toHaveBeenCalledTimes(1)

    vi.mocked(dump.choosePgDump).mockResolvedValueOnce(old as never)
    await user.click(button("Choose…"))
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        "That is pg_dump 14.16. This database needs 17 or newer.",
        expect.anything(),
      ),
    )
    await screen.findByText("pg_dump 17.2")

    vi.mocked(dump.choosePgDump).mockRejectedValueOnce(
      new AppError("VALIDATION", "/bin/ls is not a pg_dump."),
    )
    await user.click(button("Choose…"))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
  })

  it("shows why the server could not be asked, and tries again", async () => {
    vi.mocked(dump.findTools).mockRejectedValueOnce(
      new AppError("CONN_REFUSED", "connection refused"),
    )
    const user = await show()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "connection refused",
    )
    await user.click(button("Try again"))
    await screen.findByText("pg_dump 17.2")
  })
})

describe("with a pg_dump that lacks security fixes", () => {
  const unsafe = tools({
    server: "14.16",
    needed: 14,
    tool: old,
    found: [old],
    safeFrom: "14.24",
    install: "brew install libpq",
  })

  it("refuses SQL, says what to install, and offers an archive", async () => {
    vi.mocked(dump.findTools).mockResolvedValue(unsafe)
    const user = await show()
    await screen.findByText("SQL needs pg_dump 14.24 or newer")
    expect(screen.getByText(/Yours is 14\.16/)).toBeVisible()
    expect(screen.getByText("brew install libpq")).toBeVisible()
    expect(button("Save to file…")).toBeDisabled()

    await user.click(button("Use an archive"))
    expect(screen.queryByText("SQL needs pg_dump 14.24 or newer")).toBeNull()
    expect(screen.getByText(/Only dump servers you trust/)).toBeVisible()
    await user.click(button("Save to file…"))
    expect(dump.startDump).toHaveBeenCalledWith(
      "job-1",
      expect.objectContaining({ format: "custom" }),
    )
  })

  it("allows SQL once it is updated", async () => {
    vi.mocked(dump.findTools).mockResolvedValueOnce({
      ...unsafe,
      install: "",
    } as DumpTools)
    const user = await show()
    await screen.findByText(/Update it from postgresql\.org/)
    await user.click(button("Check again"))
    await screen.findByText("pg_dump 17.2")
    expect(button("Save to file…")).toBeEnabled()
  })

  it("says that another one is used than the one chosen", async () => {
    vi.mocked(dump.choosePgDump).mockResolvedValueOnce(old as never)
    vi.mocked(dump.findTools).mockResolvedValue(
      tools({ server: "14.16", needed: 14 }),
    )
    const user = await show()
    await screen.findByText("pg_dump 17.2")
    await user.click(button("Choose…"))
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        "That is pg_dump 14.16, which lacks security fixes. 17.2 is used.",
        expect.anything(),
      ),
    )
  })
})

describe("a dump", () => {
  it("shows no command when none is safe", async () => {
    vi.mocked(dump.startDump).mockResolvedValue({ path: "/x.sql", restore: "" })
    await start()
    act(() => job.onDone?.(undefined))
    await screen.findByText(/Use a psql with the security fixes/)
    expect(screen.queryByRole("button", { name: "Copy command" })).toBeNull()
    expect(screen.getByText(/On another computer/)).toBeVisible()
  })

  it("shows where it is, and then how to restore the file", async () => {
    await start()
    expect(screen.getByText("Reading the structure")).toBeVisible()

    act(() => job.onProgress?.(progress()))
    expect(screen.getByText("Table public.orders")).toBeVisible()
    expect(screen.getByText("3 tables so far, 2.0 KB")).toBeVisible()
    // pg_dump knows no total, so neither do we.
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow")

    act(() => {
      job.onProgress?.(progress({ warnings: "pg_dump: warning: careful" }))
      job.onDone?.(undefined)
    })
    await screen.findByRole("heading", { name: "Dumped shop" })
    expect(screen.getByText("/Users/x/Backups/shop.sql")).toBeVisible()
    expect(screen.getByText("pg_dump: warning: careful")).toBeVisible()
    expect(
      screen.getByText("psql --file=/Users/x/Backups/shop.sql"),
    ).toBeVisible()
    expect(toast.success).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalled()
  })

  it("shows what pg_dump said when it failed, and goes back with the choices", async () => {
    const user = await show()
    await screen.findByText("pg_dump 17.2")
    await user.click(button("Structure only"))
    await user.click(button("Save to file…"))
    await screen.findByRole("progressbar")
    act(() =>
      job.onError?.(
        new AppError("INTERNAL", "pg_dump stopped.", {
          detail: "pg_dump: error: permission denied for table t",
        }),
      ),
    )
    await screen.findByRole("heading", { name: "The dump failed" })
    expect(
      screen.getByText("pg_dump: error: permission denied for table t"),
    ).toBeVisible()

    await user.click(button("Back to the options"))
    expect(button("Structure only")).toHaveAttribute("aria-pressed", "true")
  })

  it("is cancelled, and ends when pg_dump has stopped", async () => {
    const user = await start()
    await user.click(button("Cancel dump"))
    expect(query.cancel).toHaveBeenCalledWith("job-1")
    expect(button("Cancelling…")).toBeDisabled()

    act(() => job.onError?.(new AppError("CANCELLED", "Cancelled.")))
    await screen.findByRole("heading", { name: "The dump was cancelled" })
    expect(screen.getByText(/No file was written/)).toBeVisible()
    await user.click(button("Close"))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("goes on when hidden, says how it ended, and the command shows it", async () => {
    const user = await start()
    await user.click(button("Hide"))
    expect(screen.queryByRole("dialog")).toBeNull()

    act(() => runMenuCommand("database.dump"))
    await screen.findByRole("heading", { name: "Dumping shop" })
    await user.keyboard("{Escape}")
    act(() => job.onDone?.(undefined))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Dumped to shop.sql.",
        expect.anything(),
      ),
    )

    act(() => runMenuCommand("database.dump"))
    await screen.findByRole("heading", { name: "Dumped shop" })
    await user.click(button("New dump"))
    await screen.findByText("pg_dump 17.2")
  })
})

it("has no command without a connection", () => {
  useConnectionStore.setState({ activeKey: null })
  renderWithProviders(<DumpWindow />)
  act(() => runMenuCommand("database.dump"))
  expect(screen.queryByRole("dialog")).toBeNull()
})
