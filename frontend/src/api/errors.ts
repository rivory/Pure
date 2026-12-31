import { z } from "zod"

// Codes of internal/apperr. Keep in step with the Code constants there.
export const APP_ERROR_CODES = [
  "CONN_REFUSED",
  "AUTH_FAILED",
  "PASSWORD_REQUIRED",
  "TLS",
  "NOT_FOUND",
  "CANCELLED",
  "VALIDATION",
  "BUSY",
  "CONFIRM_REQUIRED",
  "CONFIRM_PRODUCTION",
  "PERMISSION_DENIED",
  "CONFLICT",
  "INTERNAL",
] as const

export type AppErrorCode = (typeof APP_ERROR_CODES)[number]

// The JSON encoding of apperr.Error (see apperr.WireJSON).
const wireSchema = z.object({
  code: z.enum(APP_ERROR_CODES),
  message: z.string(),
  detail: z.string().optional(),
  retryable: z.boolean().optional(),
})

const UNKNOWN_MESSAGE = "Unknown error"

export class AppError extends Error {
  code: AppErrorCode
  detail?: string
  retryable: boolean

  constructor(
    code: AppErrorCode,
    message: string,
    options: { detail?: string; retryable?: boolean } = {},
  ) {
    super(message)
    // Keeps instanceof working when the target compiles classes to functions.
    Object.setPrototypeOf(this, new.target.prototype)
    this.name = "AppError"
    this.code = code
    this.detail = options.detail
    this.retryable = options.retryable ?? false
  }
}

function fromWire(value: unknown): AppError | undefined {
  const parsed = wireSchema.safeParse(value)
  if (!parsed.success) return undefined

  const { code, message, detail, retryable } = parsed.data
  return new AppError(code, message || UNKNOWN_MESSAGE, { detail, retryable })
}

function fromMessage(message: string): AppError {
  try {
    const wire = fromWire(JSON.parse(message))
    if (wire) return wire
  } catch {
    // Not JSON: a plain message.
  }

  return new AppError("INTERNAL", message || UNKNOWN_MESSAGE)
}

// toAppError turns anything a call can reject with into an AppError. Wails
// rejects with new Error(string) or, for some failures, with a bare string.
// The string is either the plain message or the JSON of apperr.Error. It never
// throws.
export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e
  if (e instanceof Error) return fromMessage(e.message)
  if (typeof e === "string") return fromMessage(e)

  // An already decoded apperr.Error, as an event payload carries it.
  const wire = fromWire(e)
  if (wire) return wire

  if (typeof e === "object" && e !== null && "message" in e) {
    const { message } = e
    if (typeof message === "string") return fromMessage(message)
  }

  return new AppError("INTERNAL", UNKNOWN_MESSAGE)
}
