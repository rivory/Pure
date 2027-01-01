import { z } from "zod"
import { strings } from "@/shared/strings"
import { sshSchema } from "./ssh-schema"
import { isVerifyMode, sslModeSchema } from "./ssl-mode-select"

const messages = strings.connections.form

// The port is typed in a text field, so it is a string in the form and a number
// after validation. Any number from 1 to 65535, not only four digits.
const portSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, messages.portInvalid)
  .transform(Number)
  .pipe(
    z
      .number()
      .int()
      .min(1, messages.portInvalid)
      .max(65535, messages.portInvalid),
  )

// Seconds, typed in a text field like the port. Empty means no limit.
const timeoutSchema = z
  .string()
  .trim()
  .regex(/^\d*$/, messages.timeoutInvalid)
  .transform(Number)
  .pipe(z.number().int().max(86400, messages.timeoutInvalid))

// The values of the connection form. `useSystemRoots` lives in the form only: it
// says that a verify mode is meant to use the roots of the system, so no
// certificate is needed.
export const connectionFormSchema = z
  .object({
    name: z.string().trim(),
    host: z.string().trim().min(1, messages.required.host),
    port: portSchema,
    username: z.string().trim().min(1, messages.required.username),
    // On an edit, empty means: keep the current password.
    password: z.string(),
    database: z.string().trim(),
    sslMode: sslModeSchema,
    sslRootCert: z.string(),
    useSystemRoots: z.boolean(),
    savePassword: z.boolean(),
    readOnly: z.boolean(),
    production: z.boolean(),
    statementTimeout: timeoutSchema,
    ssh: sshSchema,
  })
  .superRefine((values, ctx) => {
    if (values.ssh.enabled && values.host.startsWith("/")) {
      ctx.addIssue({
        code: "custom",
        path: ["host"],
        message: strings.connections.ssh.unixSocket,
      })
      return
    }
    if (!isVerifyMode(values.sslMode)) return

    if (values.host.startsWith("/")) {
      ctx.addIssue({
        code: "custom",
        path: ["host"],
        message: messages.unixSocket,
      })
    }
    if (values.sslRootCert.trim() === "" && !values.useSystemRoots) {
      ctx.addIssue({
        code: "custom",
        path: ["sslRootCert"],
        message: messages.certificate.required,
      })
    }
  })

// What the user types, and what the form gives back once it is valid.
export type ConnectionFormInput = z.input<typeof connectionFormSchema>
export type ConnectionFormValues = z.output<typeof connectionFormSchema>
