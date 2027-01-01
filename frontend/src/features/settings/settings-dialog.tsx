import { useId, useRef, useState, type RefObject } from "react"
import { useMotionStore, type Motion } from "@/features/settings/motion-store"
import { useThemeStore, type Theme } from "@/features/settings/theme-store"
import { strings } from "@/shared/strings"
import { Dialog } from "@/shared/ui/dialog"
import { Kbd } from "@/shared/ui/kbd"
import { Label } from "@/shared/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
import { WindowContent, WindowNavItem } from "@/shared/ui/window"
import { shortcuts } from "./shortcuts"

const text = strings.settings
const themes: readonly Theme[] = ["dark", "light"]
const motions: readonly Motion[] = ["system", "full", "calm", "off"]
const sections = ["general", "shortcuts"] as const
type Section = (typeof sections)[number]

// The settings of the app. It has no trigger: the caller says when it is open.
export function SettingsDialog({
  open,
  onOpenChange,
  section,
}: {
  open: boolean
  // The section it opens on, the first one by default.
  section?: Section
  onOpenChange: (open: boolean) => void
}) {
  const first = useRef<HTMLButtonElement>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <WindowContent
        title={text.title}
        description={text.description}
        className="h-[520px] sm:max-w-[760px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          first.current?.focus()
        }}
      >
        <Sections first={first} start={section} />
      </WindowContent>
    </Dialog>
  )
}

// Mounted when the window opens, so that it starts on the section asked for.
function Sections({
  first,
  start = "general",
}: {
  first: RefObject<HTMLButtonElement | null>
  start?: Section
}) {
  const [section, setSection] = useState<Section>(start)

  return (
    <div className="flex min-h-0 flex-1 border-t border-ps-line">
      <nav
        aria-label={text.sectionsLabel}
        className="flex w-46 flex-none flex-col gap-1 border-r border-ps-line p-3"
      >
        {sections.map((name) => (
          <WindowNavItem
            key={name}
            ref={name === start ? first : undefined}
            current={name === section}
            onClick={() => setSection(name)}
          >
            {text.sections[name]}
          </WindowNavItem>
        ))}
      </nav>
      <div
        // A new one per section, so that it starts at its top.
        key={section}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-4"
      >
        {section === "general" ? <General /> : <Shortcuts />}
      </div>
    </div>
  )
}

function General() {
  const theme = useThemeStore((s) => s.theme)
  const setTheme = useThemeStore((s) => s.setTheme)
  const motion = useMotionStore((s) => s.motion)
  const setMotion = useMotionStore((s) => s.setMotion)
  const id = useId()

  return (
    <div className="grid gap-5">
      <div className="grid gap-1.5">
        <Label htmlFor={id}>{text.theme}</Label>
        <Select value={theme} onValueChange={(v) => setTheme(v as Theme)}>
          <SelectTrigger id={id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {themes.map((t) => (
              <SelectItem key={t} value={t}>
                {text.themes[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <fieldset className="grid gap-3">
        <legend className="mb-3 text-sm font-medium">{text.motion}</legend>
        {motions.map((option) => (
          <label key={option} className="flex items-center gap-3 text-sm">
            <input
              type="radio"
              name="motion"
              value={option}
              checked={option === motion}
              onChange={() => setMotion(option)}
              className="size-4 flex-none accent-ps-accent"
            />
            {text.motions[option]}
          </label>
        ))}
        <p className="text-xs text-ps-muted">{text.motionHint}</p>
      </fieldset>
    </div>
  )
}

function Shortcuts() {
  return (
    <div className="grid gap-5">
      {shortcuts.map(({ title, rows }) => (
        <section key={title} aria-label={title}>
          <h3 className="mb-1 text-sm font-medium">{title}</h3>
          <dl>
            {rows.map(({ name, keys }) => (
              <div
                key={name}
                className="flex h-8 items-center justify-between gap-4 border-b border-ps-line text-sm last:border-b-0"
              >
                <dt className="text-ps-text2">{name}</dt>
                <dd>
                  <Kbd>{keys}</Kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}
