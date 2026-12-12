import type { model } from "@/api"

// Go sends the uuid as a string although the generated type says number[].
export function makeConnection(
  overrides: Partial<Omit<model.Connection, "uuid">> & { uuid?: string } = {},
): model.Connection {
  const { uuid = "uuid-1", ...rest } = overrides
  return {
    id: 1,
    uuid: uuid as unknown as number[],
    name: "Local",
    type: "postgres",
    host: "localhost",
    port: 5432,
    username: "postgres",
    database: "postgres",
    sslMode: "",
    sslRootCert: "",
    savePassword: true,
    ...rest,
  }
}
