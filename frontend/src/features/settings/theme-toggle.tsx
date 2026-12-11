import { Moon, Sun } from "lucide-react"
import { Button } from "@/shared/ui/button"
import { useTheme } from "@/features/settings/theme-store"

// The floating button that switches between the dark and the light theme.
export function ThemeToggle() {
  const { theme, toggle } = useTheme()

  return (
    <div id="theme-toggle" className="fixed top-8 right-4 z-50">
      <Button variant="secondary" size="sm" onClick={toggle}>
        {theme === "dark" ? (
          <Sun size={16} className="text-white" />
        ) : (
          <Moon size={16} className="text-black" />
        )}
      </Button>
    </div>
  )
}
