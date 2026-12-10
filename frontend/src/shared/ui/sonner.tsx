import { Toaster as Sonner, type ToasterProps } from "sonner"

import { useTheme } from "@/features/settings/theme-context"

// The old toast sat at the bottom right for 5 seconds and had a close button.
const Toaster = ({ ...props }: ToasterProps) => {
  const { theme } = useTheme()

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      position="bottom-right"
      duration={5000}
      closeButton
      richColors
      style={
        {
          // A modal dialog sets pointer-events: none on the page; the toaster must
          // stay clickable on top of it (see shared/lib/toaster.ts).
          pointerEvents: "auto",
          "--normal-bg": "hsl(var(--popover))",
          "--normal-text": "hsl(var(--popover-foreground))",
          "--normal-border": "hsl(var(--border))",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
