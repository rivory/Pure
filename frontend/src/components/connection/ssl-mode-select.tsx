import { z } from "zod"

import { Label } from "@/components/ui/label"
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select"

// The values the backend accepts. The empty one means "automatic": prefer for a
// local host, require otherwise. verify-ca and verify-full come with the
// certificate field, which is not built yet.
export const sslModeSchema = z.enum(["", "prefer", "require", "disable"])
export type SSLMode = z.infer<typeof sslModeSchema>

// Radix does not accept an empty value for an item, so the empty mode is
// shown under this one.
const AUTO = "auto"

const options: { value: SSLMode, label: string }[] = [
    { value: "", label: "Automatic" },
    { value: "prefer", label: "Prefer encryption" },
    { value: "require", label: "Require encryption" },
    { value: "disable", label: "No encryption" },
]

// A row of the connection forms: the label and the select.
export function SSLModeSelect({ value, onChange }: {
    value: SSLMode,
    onChange: (value: SSLMode) => void,
}) {
    return (
        <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="sslMode" className="text-right">
                SSL
            </Label>
            <Select
                value={value === "" ? AUTO : value}
                onValueChange={(v) => onChange(sslModeSchema.parse(v === AUTO ? "" : v))}
            >
                <SelectTrigger id="sslMode" className="col-span-3">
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
        </div>
    )
}
