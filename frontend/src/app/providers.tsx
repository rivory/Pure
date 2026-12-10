import { StrictMode, useState, type ReactNode } from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { createQueryClient } from "@/app/query-client"

// Everything the app needs around its first component.
export function Providers({ children }: { readonly children: ReactNode }) {
  const [queryClient] = useState(createQueryClient)

  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </StrictMode>
  )
}
