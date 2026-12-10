import type { model } from "@/api"

// connectionKey is the identity of a connection: its uuid. Names are not
// unique, so they must never be used to tell connections apart.
//
// The generated type says uuid is number[], but Go marshals uuid.UUID as a JSON
// string ("0b1c...": it implements encoding.TextMarshaler), so at runtime it is
// a string. Both shapes are accepted, in case the generator or the Go type
// changes.
export function connectionKey(c: Pick<model.Connection, "uuid">): string {
  const uuid: unknown = c.uuid
  if (typeof uuid === "string") return uuid
  if (Array.isArray(uuid)) return uuid.join(",")
  return ""
}
