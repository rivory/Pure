import { Toaster as Sonner, type ToasterProps } from "sonner"

import { useTheme } from "@/features/settings/theme-store"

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
      // Clear of the pager and of the bar of staged changes.
      offset={{ bottom: 112, right: 16 }}
      toastOptions={{
        classNames: {
          success: "[&_[data-icon]]:text-ps-ok",
          error: "[&_[data-icon]]:text-ps-err",
        },
      }}
      style={
        {
          // A modal dialog sets pointer-events: none on the page; the toaster must
          // stay clickable on top of it (see shared/lib/toaster.ts).
          pointerEvents: "auto",
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
