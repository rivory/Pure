import type { SSLMode } from "./ssl-mode-select"

// What a pasted connection URL gives the form. Only the fields the URL names
// are set, so that pasting never wipes what the user typed elsewhere.
export interface ParsedConnectionUrl {
  username?: string
  password?: string
  host?: string
  port?: number
  database?: string
  sslMode?: SSLMode
}

// A note to show next to the form, as a code the form turns into a sentence
// (the strings live in shared/strings.ts).
export type UrlNote =
  | { kind: "allowMapped" }
  | { kind: "unknownSslMode"; value: string }
  | { kind: "rootCertFile" }
  | { kind: "ignored"; names: string[] }

export type ParseResult =
  | { ok: true; values: ParsedConnectionUrl; notes: UrlNote[] }
  | { ok: false; reason: "notAUrl" | "keyValue" | "manyHosts" | "invalid" }

const SSL_MODES: ReadonlySet<string> = new Set([
  "disable",
  "prefer",
  "require",
  "verify-ca",
  "verify-full",
])

// True for text that looks like a connection URL: what the user pastes is
// trimmed first.
export function looksLikeConnectionUrl(text: string): boolean {
  return /^postgres(ql)?:\/\//i.test(text.trim())
}

// True for a host=... dbname=... string, which parseConnectionUrl refuses with
// a reason, so the form can say why nothing was filled in.
export function looksLikeKeyValueString(text: string): boolean {
  return /^\w+\s*=/.test(text.trim()) && !text.includes("://")
}

// Reads postgres://user:password@host:port/database?sslmode=... in the
// frontend, so that the password never has to come back from Go. User, password
// and database are percent-decoded. A key=value string and a list of hosts are
// refused. A missing port is the default 5432.
export function parseConnectionUrl(input: string): ParseResult {
  const text = input.trim()
  if (looksLikeKeyValueString(text)) return { ok: false, reason: "keyValue" }
  if (!looksLikeConnectionUrl(text)) return { ok: false, reason: "notAUrl" }

  // Several hosts: postgres://a:5432,b:5432/db. The authority ends at the first
  // "/" or "?", and "@" separates the credentials from the hosts.
  const authority = text.replace(/^[a-z]+:\/\//i, "").split(/[/?#]/)[0]
  const hosts = authority.slice(authority.lastIndexOf("@") + 1)
  if (hosts.includes(",")) return { ok: false, reason: "manyHosts" }

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { ok: false, reason: "invalid" }
  }

  const values: ParsedConnectionUrl = {}
  const notes: UrlNote[] = []
  try {
    if (url.username) values.username = decodeURIComponent(url.username)
    if (url.password) values.password = decodeURIComponent(url.password)
    const path = url.pathname.replace(/^\//, "")
    if (path) values.database = decodeURIComponent(path)
  } catch {
    return { ok: false, reason: "invalid" } // a stray "%"
  }
  if (url.hostname) {
    // URL keeps the brackets of an IPv6 address; the form does not want them.
    values.host = url.hostname.replace(/^\[|\]$/g, "")
  }
  values.port = url.port ? Number(url.port) : 5432

  const ignored: string[] = []
  for (const [name, value] of url.searchParams) {
    if (name === "sslmode") {
      if (SSL_MODES.has(value)) {
        values.sslMode = value as SSLMode
      } else if (value === "allow") {
        values.sslMode = "prefer"
        notes.push({ kind: "allowMapped" })
      } else {
        notes.push({ kind: "unknownSslMode", value })
      }
    } else if (name === "sslrootcert") {
      notes.push({ kind: "rootCertFile" })
    } else {
      ignored.push(name)
    }
  }
  if (ignored.length > 0) notes.push({ kind: "ignored", names: ignored })

  return { ok: true, values, notes }
}
