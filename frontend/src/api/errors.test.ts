import { describe, expect, it } from "vitest"
import { APP_ERROR_CODES, AppError, toAppError } from "./errors"

const body = (o: object) => JSON.stringify(o)

describe("toAppError", () => {
  it.each(APP_ERROR_CODES)("parses a JSON body with code %s", (code) => {
    const err = toAppError(new Error(body({ code, message: "boom" })))

    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe(code)
    expect(err.message).toBe("boom")
  })

  it("keeps detail and retryable from the JSON body", () => {
    const err = toAppError(
      new Error(
        body({
          code: "CONN_REFUSED",
          message: "connection refused",
          detail: "host unreachable",
          retryable: true,
        }),
      ),
    )

    expect(err.detail).toBe("host unreachable")
    expect(err.retryable).toBe(true)
  })

  it("defaults retryable to false and detail to undefined", () => {
    const err = toAppError(
      new Error(body({ code: "TLS", message: "bad cert" })),
    )

    expect(err.retryable).toBe(false)
    expect(err.detail).toBeUndefined()
  })

  it("wraps a plain text Error as INTERNAL", () => {
    const err = toAppError(new Error("something failed"))

    expect(err.code).toBe("INTERNAL")
    expect(err.message).toBe("something failed")
    expect(err.retryable).toBe(false)
  })

  it("reads a string rejection", () => {
    const err = toAppError("plain string rejection")

    expect(err.code).toBe("INTERNAL")
    expect(err.message).toBe("plain string rejection")
  })

  it("reads a JSON body in a string rejection", () => {
    const err = toAppError(body({ code: "NOT_FOUND", message: "gone" }))

    expect(err.code).toBe("NOT_FOUND")
    expect(err.message).toBe("gone")
  })

  it("keeps the text of malformed JSON as the message", () => {
    const err = toAppError(new Error('{"code": "TLS", "message": '))

    expect(err.code).toBe("INTERNAL")
    expect(err.message).toBe('{"code": "TLS", "message": ')
  })

  it("treats an unknown code as INTERNAL and keeps the text", () => {
    const text = body({ code: "WHAT", message: "odd" })
    const err = toAppError(new Error(text))

    expect(err.code).toBe("INTERNAL")
    expect(err.message).toBe(text)
  })

  it("treats JSON of the wrong shape as plain text", () => {
    for (const text of ["42", "null", "[]", '"x"', body({ code: "TLS" })]) {
      const err = toAppError(new Error(text))

      expect(err.code).toBe("INTERNAL")
      expect(err.message).toBe(text)
    }
  })

  it("does not throw for undefined, null, objects and empty strings", () => {
    const inputs: unknown[] = [
      undefined,
      null,
      {},
      [],
      42,
      Symbol("x"),
      "",
      new Error(""),
      { message: 5 },
    ]

    for (const input of inputs) {
      const err = toAppError(input)

      expect(err).toBeInstanceOf(AppError)
      expect(err.code).toBe("INTERNAL")
      expect(err.message).not.toBe("")
    }
  })

  it("reads the message of a plain object", () => {
    const err = toAppError({ message: "from an object" })

    expect(err.code).toBe("INTERNAL")
    expect(err.message).toBe("from an object")
  })

  it("accepts an already decoded apperr object", () => {
    const err = toAppError({
      code: "CANCELLED",
      message: "stopped",
      retryable: false,
    })

    expect(err.code).toBe("CANCELLED")
    expect(err.message).toBe("stopped")
  })

  it("returns an AppError unchanged", () => {
    const original = new AppError("AUTH_FAILED", "nope", { retryable: true })

    expect(toAppError(original)).toBe(original)
  })
})

describe("AppError", () => {
  it("is an Error with a name and a working instanceof", () => {
    const err = new AppError("VALIDATION", "bad input", { detail: "port" })

    expect(err).toBeInstanceOf(Error)
    expect(err).toBeInstanceOf(AppError)
    expect(err.name).toBe("AppError")
    expect(err.code).toBe("VALIDATION")
    expect(err.detail).toBe("port")
    expect(err.retryable).toBe(false)
  })
})
