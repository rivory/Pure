import { z } from "zod"

import { strings } from "@/shared/strings"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
import { Field } from "./form-field"

// The values the backend accepts. The empty one means "automatic": prefer for a
// local host, require otherwise.
export const sslModeSchema = z.enum([
  "",
  "disable",
  "prefer",
  "require",
  "verify-ca",
  "verify-full",
])
export type SSLMode = z.infer<typeof sslModeSchema>

// The modes that check the server's certificate.
export function isVerifyMode(mode: string): boolean {
  return mode === "verify-ca" || mode === "verify-full"
}

// Radix does not accept an empty value for an item, so the empty mode is
// shown under this one.
const AUTO = "auto"

const options: { value: SSLMode; label: string }[] = [
  { value: "", label: strings.connections.sslModes.automatic },
  { value: "prefer", label: strings.connections.sslModes.prefer },
  { value: "require", label: strings.connections.sslModes.require },
  { value: "verify-ca", label: strings.connections.sslModes.verifyCa },
  { value: "verify-full", label: strings.connections.sslModes.verifyFull },
  { value: "disable", label: strings.connections.sslModes.disable },
]

export const sslModeLabel = (mode: string): string =>
  options.find((o) => o.value === mode)?.label ?? mode

// A row of the connection form: the label and the select.
export function SSLModeSelect({
  value,
  onChange,
}: {
  value: SSLMode
  onChange: (value: SSLMode) => void
}) {
  return (
    <Field id="sslMode" label={strings.connections.fields.ssl}>
      <Select
        value={value === "" ? AUTO : value}
        onValueChange={(v) =>
          onChange(sslModeSchema.parse(v === AUTO ? "" : v))
        }
      >
        <SelectTrigger id="sslMode">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value === "" ? AUTO : o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}
