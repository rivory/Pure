import type { model } from "@/api"
import { isLocalHost } from "@/shared/lib/is-local-host"

export const environments = ["local", "remote", "production"] as const
export type Environment = (typeof environments)[number]

// What the list groups connections by. Behind a tunnel, localhost is the SSH
// server.
export function environment(c: model.Connection): Environment {
  if (c.production) return "production"
  return isLocalHost(c.host) && !c.ssh?.enabled ? "local" : "remote"
}
