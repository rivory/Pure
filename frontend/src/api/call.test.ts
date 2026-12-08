import { describe, expect, it } from "vitest"
import { call } from "./call"
import { AppError } from "./errors"

async function rejection(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn()
  } catch (e) {
    return e
  }
  throw new Error("expected a rejection")
}

describe("call", () => {
  it("resolves with the value of fn", async () => {
    await expect(call(() => Promise.resolve(42))).resolves.toBe(42)
  })

  it("converts an Error into an AppError", async () => {
    const e = await rejection(() =>
      call(() => Promise.reject(new Error("it broke"))),
    )

    expect(e).toBeInstanceOf(AppError)
    expect(e).toMatchObject({ code: "INTERNAL", message: "it broke" })
  })

  it("converts a string rejection into an AppError", async () => {
    const e = await rejection(() => call(() => Promise.reject("just text")))

    expect(e).toBeInstanceOf(AppError)
    expect(e).toMatchObject({ code: "INTERNAL", message: "just text" })
  })

  it("converts an Error with a JSON body into a coded AppError", async () => {
    const text = JSON.stringify({
      code: "AUTH_FAILED",
      message: "wrong password",
      detail: "role postgres",
      retryable: false,
    })
    const e = await rejection(() => call(() => Promise.reject(new Error(text))))

    expect(e).toBeInstanceOf(AppError)
    expect(e).toMatchObject({
      code: "AUTH_FAILED",
      message: "wrong password",
      detail: "role postgres",
      retryable: false,
    })
  })

  it("converts an error thrown synchronously by fn", async () => {
    const e = await rejection(() =>
      call(() => {
        throw new Error("sync")
      }),
    )

    expect(e).toBeInstanceOf(AppError)
    expect(e).toMatchObject({ code: "INTERNAL", message: "sync" })
  })
})
