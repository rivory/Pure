import { StrictMode, useState, type ReactNode } from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { ThemeProvider } from "@/features/settings/theme-context"
import { createQueryClient } from "@/app/query-client"

// Everything the app needs around its first component.
export function Providers({ children }: { readonly children: ReactNode }) {
  const [queryClient] = useState(createQueryClient)

  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>{children}</ThemeProvider>
      </QueryClientProvider>
    </StrictMode>
  )
}
