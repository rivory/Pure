import { useMotionStore, type Motion } from "@/features/settings/motion-store"
import { useThemeStore, type Theme } from "@/features/settings/theme-store"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { strings } from "@/shared/strings"

const themes: readonly Theme[] = ["dark", "light"]
const motions: readonly Motion[] = ["system", "full", "calm", "off"]

// The settings of the app. It has no trigger: the caller says when it is open.
export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const theme = useThemeStore((s) => s.theme)
  const setTheme = useThemeStore((s) => s.setTheme)
  const motion = useMotionStore((s) => s.motion)
  const setMotion = useMotionStore((s) => s.setMotion)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[425px]"
        // The focus starts on the current theme, not on the first radio button:
        // a Space there would change the theme.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const dialog = event.currentTarget as HTMLElement
          dialog.querySelector<HTMLInputElement>("input:checked")?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{strings.settings.title}</DialogTitle>
          <DialogDescription>{strings.settings.description}</DialogDescription>
        </DialogHeader>
        <ChoiceGroup
          name="theme"
          legend={strings.settings.theme}
          options={themes}
          labels={strings.settings.themes}
          value={theme}
          onChange={setTheme}
        />
        <ChoiceGroup
          name="motion"
          legend={strings.settings.motion}
          options={motions}
          labels={strings.settings.motions}
          value={motion}
          onChange={setMotion}
        />
      </DialogContent>
    </Dialog>
  )
}

// A segmented control made of native radio buttons, so that the arrow keys and
// screen readers work as they do for any radio group.
function ChoiceGroup<T extends string>({
  name,
  legend,
  options,
  labels,
  value,
  onChange,
}: {
  name: string
  legend: string
  options: readonly T[]
  labels: Record<T, string>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <fieldset>
      <legend className="mb-2 font-medium">{legend}</legend>
      <div className="flex gap-1 rounded-lg border border-ps-line p-1">
        {options.map((option) => (
          <label
            key={option}
            className="flex-1 cursor-pointer rounded-md px-3 py-1 text-center text-ps-text2 transition-colors hover:text-ps-text has-checked:bg-ps-raise has-checked:text-ps-text has-focus-visible:outline-2 has-focus-visible:outline-ps-link"
          >
            <input
              type="radio"
              name={name}
              value={option}
              checked={option === value}
              onChange={() => onChange(option)}
              className="sr-only"
            />
            {labels[option]}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
