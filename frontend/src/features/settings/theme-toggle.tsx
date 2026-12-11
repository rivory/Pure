import type { ComponentProps } from "react"
import { Moon, Sun } from "lucide-react"
import { Button } from "@/shared/ui/button"
import { useTheme } from "@/features/settings/theme-store"
import { strings } from "@/shared/strings"

// The icon button that switches between the dark and the light theme. The
// caller places it (the top bar) and passes its layout props.
export function ThemeToggle(props: ComponentProps<typeof Button>) {
  const { theme, toggle } = useTheme()
  const label =
    theme === "dark" ? strings.app.switchToLight : strings.app.switchToDark

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      onClick={toggle}
      {...props}
    >
      {theme === "dark" ? <Sun /> : <Moon />}
    </Button>
  )
}
