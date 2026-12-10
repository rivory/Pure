import { beforeEach, describe, expect, it, vi } from "vitest"

import { toastError } from "@/shared/toast"
import { createQueryClient } from "./query-client"

vi.mock("@/shared/toast", () => ({ toastError: vi.fn() }))

describe("createQueryClient", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("does not retry and does not refetch on focus", () => {
    const defaults = createQueryClient().getDefaultOptions().queries

    expect(defaults?.retry).toBe(false)
    expect(defaults?.refetchOnWindowFocus).toBe(false)
  })

  it("shows a failed query as a toast with its title", async () => {
    const error = new Error("boom")

    await createQueryClient()
      .fetchQuery({
        queryKey: ["q"],
        queryFn: () => Promise.reject(error),
        meta: { errorTitle: "Loading failed" },
      })
      .catch(() => undefined)

    expect(toastError).toHaveBeenCalledWith(error, "Loading failed")
  })

  it("stays quiet for a silent query", async () => {
    await createQueryClient()
      .fetchQuery({
        queryKey: ["q"],
        queryFn: () => Promise.reject(new Error("boom")),
        meta: { silent: true },
      })
      .catch(() => undefined)

    expect(toastError).not.toHaveBeenCalled()
  })

  it("shows a failed mutation as a toast with its title", async () => {
    const client = createQueryClient()
    const error = new Error("denied")

    await client
      .getMutationCache()
      .build(client, {
        mutationFn: () => Promise.reject(error),
        meta: { errorTitle: "Saving failed" },
      })
      .execute(undefined)
      .catch(() => undefined)

    expect(toastError).toHaveBeenCalledWith(error, "Saving failed")
  })
})
