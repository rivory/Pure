// Whether a host is this machine: localhost, an address of 127.0.0.0/8 or ::1
// (with or without brackets), or a unix socket directory. The same rule as
// isLocalHost in internal/model/connection.go, which picks the SSL mode of an
// "automatic" connection: keep the two in step. Used to warn about weak
// encryption on a remote host.
export function isLocalHost(host: string): boolean {
  if (host.startsWith("/")) return true

  const name =
    host.length >= 2 && host.startsWith("[") && host.endsWith("]")
      ? host.slice(1, -1)
      : host
  if (name.toLowerCase() === "localhost") return true
  if (name === "::1") return true

  // 127.0.0.0/8: four decimal parts, the first one 127.
  const parts = name.split(".")
  return (
    parts.length === 4 &&
    parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255) &&
    parts[0] === "127"
  )
}
