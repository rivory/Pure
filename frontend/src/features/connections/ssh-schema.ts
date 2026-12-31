import { z } from "zod"
import type { model } from "@/api"
import { strings } from "@/shared/strings"

const messages = strings.connections.ssh.required

export const sshAuthSchema = z.enum(["agent", "key", "password"])
export type SSHAuth = z.infer<typeof sshAuthSchema>

function isPort(value: string): boolean {
  return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535
}

// The SSH part of the connection form. Nothing is checked while the tunnel is
// off, so that half-typed settings do not block the form.
export const sshSchema = z
  .object({
    enabled: z.boolean(),
    host: z.string().trim(),
    port: z.string().trim(),
    user: z.string().trim(),
    auth: sshAuthSchema,
    keyPath: z.string().trim(),
    // The password or the passphrase. On an edit, empty keeps the current one.
    secret: z.string(),
  })
  .superRefine((ssh, ctx) => {
    if (!ssh.enabled) return
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message })

    if (ssh.host === "") issue("host", messages.host)
    if (!isPort(ssh.port)) {
      issue("port", strings.connections.form.portInvalid)
    }
    if (ssh.user === "") issue("user", messages.user)
    if (ssh.auth === "key" && ssh.keyPath === "") {
      issue("keyPath", messages.keyPath)
    }
  })

export type SSHInput = z.input<typeof sshSchema>

export function sshDefaults(ssh: model.SSH | undefined): SSHInput {
  const auth = sshAuthSchema.safeParse(ssh?.auth)
  return {
    enabled: ssh?.enabled ?? false,
    host: ssh?.host ?? "",
    port: String(ssh?.port || 22),
    user: ssh?.user ?? "",
    auth: auth.success ? auth.data : "agent",
    keyPath: ssh?.keyPath ?? "",
    secret: "", // never prefilled, like the password
  }
}

// What goes to Go: the settings, and the secret apart from them. What does not
// apply is left out.
export function sshSettings(values: SSHInput): {
  ssh: model.SSH
  sshSecret: string
} {
  const { enabled, auth } = values
  if (!enabled) {
    return {
      ssh: { enabled, host: "", port: 0, user: "", auth: "", keyPath: "" },
      sshSecret: "",
    }
  }
  return {
    ssh: {
      enabled,
      host: values.host,
      port: Number(values.port),
      user: values.user,
      auth,
      keyPath: auth === "key" ? values.keyPath : "",
    },
    sshSecret: auth === "agent" ? "" : values.secret,
  }
}

// Whether Go still has the secret of these settings: it drops it when they
// change, so that the secret of one server never goes to another.
export function keepsSecret(
  saved: model.SSH | undefined,
  values: SSHInput,
): boolean {
  if (!saved?.enabled) return false
  const { ssh } = sshSettings({
    ...values,
    host: values.host.trim(),
    port: values.port.trim(),
    user: values.user.trim(),
    keyPath: values.keyPath.trim(),
  })
  return (
    ssh.host === saved.host &&
    ssh.port === saved.port &&
    ssh.user === saved.user &&
    ssh.auth === saved.auth &&
    ssh.keyPath === saved.keyPath
  )
}
