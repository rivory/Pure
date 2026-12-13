import { QueryClient } from "@tanstack/react-query"
import { waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { schema } from "@/api"
import { useSessionStore, type TabRun } from "@/features/sql/session-store"
import { useTabsStore } from "@/features/sql/tabs-store"
import { queryKeys } from "@/shared/lib/query-keys"
import { makeSnapshot } from "@/test/fixtures"
import { renderHookWithProviders } from "@/test/render"
import { refreshSnapshot, useRefreshAfterDdl } from "./refresh"

vi.mock("@/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api")>()),
  schema: { getSnapshot: vi.fn(), listDatabaseNames: vi.fn() },
}))

const snapshot = makeSnapshot([{ name: "public" }])

const result = (schemaChanged: boolean) =>
  ({ statements: [], schemaChanged }) as unknown as TabRun["result"]

beforeEach(() => {
  vi.resetAllMocks()
  useTabsStore.setState(useTabsStore.getInitialState(), true)
  useSessionStore.setState({ runs: {} })
  vi.mocked(schema.getSnapshot).mockResolvedValue(snapshot)
})

describe("useRefreshAfterDdl", () => {
  it("reads the tab's database again when a run changed the structure", async () => {
    const id = useTabsStore.getState().openTab({ database: "analytics" })
    renderHookWithProviders(() => useRefreshAfterDdl())

    useSessionStore
      .getState()
      .patch(id, { connectionKey: "a", result: result(true) })

    await waitFor(() =>
      expect(schema.getSnapshot).toHaveBeenCalledWith("a", "analytics", true),
    )
    // Another change to the tab's state is not another run.
    useSessionStore.getState().patch(id, { pageSize: 25 })
    expect(schema.getSnapshot).toHaveBeenCalledTimes(1)
  })

  it("leaves the schema alone after a run that changed none", () => {
    renderHookWithProviders(() => useRefreshAfterDdl())

    useSessionStore
      .getState()
      .patch("1", { connectionKey: "a", result: result(false) })

    expect(schema.getSnapshot).not.toHaveBeenCalled()
  })
})

describe("refreshSnapshot", () => {
  it("puts the new snapshot in the cache", async () => {
    const client = new QueryClient()

    await refreshSnapshot(client, "a", "")

    expect(client.getQueryData(queryKeys.snapshot("a", ""))).toEqual(snapshot)
  })

  it("reads once more, not once per request, while one is in progress", async () => {
    const client = new QueryClient()
    const reads = Array.from({ length: 4 }, () =>
      refreshSnapshot(client, "a", ""),
    )

    await Promise.all(reads)

    expect(schema.getSnapshot).toHaveBeenCalledTimes(2)
  })

  it("keeps what it had when the read fails", async () => {
    const client = new QueryClient()
    client.setQueryData(queryKeys.snapshot("a", ""), snapshot)
    vi.mocked(schema.getSnapshot).mockRejectedValueOnce(new Error("gone"))

    await refreshSnapshot(client, "a", "")

    expect(client.getQueryData(queryKeys.snapshot("a", ""))).toEqual(snapshot)
  })
})
