import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { SEEN_KEY, showSortNotice } from "./sort-notice"

vi.mock("sonner", () => ({ toast: { info: vi.fn() } }))

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
})

describe("showSortNotice", () => {
  it("comes back until told not to", () => {
    showSortNotice()
    showSortNotice()
    expect(toast.info).toHaveBeenCalledTimes(2)

    const options = vi.mocked(toast.info).mock.calls[0][1]
    const action = options?.action as unknown as { onClick: () => void }
    action.onClick()
    showSortNotice()

    expect(localStorage.getItem(SEEN_KEY)).toBe("1")
    expect(toast.info).toHaveBeenCalledTimes(2)
  })
})
