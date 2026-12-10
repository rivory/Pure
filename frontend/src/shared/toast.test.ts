import { beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner"

import { AppError } from "@/api/errors"
import { toastError, toastFailure, toastInfo, toastSuccess } from "./toast"

vi.mock("sonner")

describe("toastError", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("shows an AppError message with the given title", () => {
    toastError(new AppError("AUTH_FAILED", "Password rejected"), "Connect")

    expect(toast.error).toHaveBeenCalledWith("Connect", {
      description: "Password rejected",
    })
  })

  it("shows a plain Error message with the default title", () => {
    toastError(new Error("boom"))

    expect(toast.error).toHaveBeenCalledWith("Something went wrong", {
      description: "boom",
    })
  })

  it("shows a string rejection as the description", () => {
    toastError("connection refused", "Load databases")

    expect(toast.error).toHaveBeenCalledWith("Load databases", {
      description: "connection refused",
    })
  })

  it("decodes the JSON message of a wire error", () => {
    toastError(
      new Error(JSON.stringify({ code: "TLS", message: "bad certificate" })),
    )

    expect(toast.error).toHaveBeenCalledWith("Something went wrong", {
      description: "bad certificate",
    })
  })
})

describe("the other helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("toastFailure shows a red toast with a ready-made message", () => {
    toastFailure("Validation error", "name is required")

    expect(toast.error).toHaveBeenCalledWith("Validation error", {
      description: "name is required",
    })
  })

  it("toastSuccess and toastInfo pass title and description", () => {
    toastSuccess("Saved", "All good")
    toastInfo("Loading")

    expect(toast.success).toHaveBeenCalledWith("Saved", {
      description: "All good",
    })
    expect(toast.info).toHaveBeenCalledWith("Loading", {
      description: undefined,
    })
  })
})

describe("toast ids", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("passes the id through so a result can replace a loading toast", () => {
    vi.mocked(toast.info).mockReturnValue("load-1")

    const id = toastInfo("Loading", "wait")
    toastSuccess("Loaded", "ok", id)
    toastFailure("Failed", "nope", id)

    expect(id).toBe("load-1")
    expect(toast.success).toHaveBeenCalledWith("Loaded", {
      description: "ok",
      id: "load-1",
    })
    expect(toast.error).toHaveBeenCalledWith("Failed", {
      description: "nope",
      id: "load-1",
    })
  })
})
