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
  "SSH_HOST_UNKNOWN",
  "SSH_HOST_CHANGED",
  "SSH_AUTH_FAILED",
  "SSH_SECRET_REQUIRED",
  "SSH_FAILED",
  "CONFLICT",
  "INTERNAL",
] as const

export type AppErrorCode = (typeof APP_ERROR_CODES)[number]

// The key an SSH server showed, with SSH_HOST_UNKNOWN: the user compares the
// fingerprint, and trustSSHHost takes it back.
const sshHostSchema = z.object({
  address: z.string(),
  keyType: z.string(),
  fingerprint: z.string(),
})
export type SSHHost = z.infer<typeof sshHostSchema>

// The JSON encoding of apperr.Error (see apperr.WireJSON).
const wireSchema = z.object({
  code: z.enum(APP_ERROR_CODES),
  message: z.string(),
  detail: z.string().optional(),
  retryable: z.boolean().optional(),
  sshHost: sshHostSchema.optional(),
})

const UNKNOWN_MESSAGE = "Unknown error"

export class AppError extends Error {
  code: AppErrorCode
  detail?: string
  retryable: boolean
  sshHost?: SSHHost

  constructor(
    code: AppErrorCode,
    message: string,
    options: { detail?: string; retryable?: boolean; sshHost?: SSHHost } = {},
  ) {
    super(message)
    // Keeps instanceof working when the target compiles classes to functions.
    Object.setPrototypeOf(this, new.target.prototype)
    this.name = "AppError"
    this.code = code
    this.detail = options.detail
    this.retryable = options.retryable ?? false
    this.sshHost = options.sshHost
  }
}

function fromWire(value: unknown): AppError | undefined {
  const parsed = wireSchema.safeParse(value)
  if (!parsed.success) return undefined

  const { code, message, detail, retryable, sshHost } = parsed.data
  return new AppError(code, message || UNKNOWN_MESSAGE, {
    detail,
    retryable,
    sshHost,
  })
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
