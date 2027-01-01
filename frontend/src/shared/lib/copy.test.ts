import { afterEach, describe, expect, it, vi } from "vitest"
import { toastFailure, toastSuccess } from "@/shared/toast"
import { copy } from "./copy"

vi.mock("@/shared/toast", () => ({
  toastFailure: vi.fn(),
  toastSuccess: vi.fn(),
}))

const clipboard = (writeText: () => Promise<void>) =>
  vi.stubGlobal("navigator", { clipboard: { writeText } })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("copy", () => {
  it("says what was copied", async () => {
    clipboard(() => Promise.resolve())
    await copy("42", "Copied the value.")
    expect(toastSuccess).toHaveBeenCalledWith("Copied the value.")
    expect(toastFailure).not.toHaveBeenCalled()
  })

  it("says so when the clipboard refuses", async () => {
    clipboard(() => Promise.reject(new Error("denied")))
    await copy("42", "Copied the value.")
    expect(toastFailure).toHaveBeenCalledOnce()
    expect(toastSuccess).not.toHaveBeenCalled()
  })
})
