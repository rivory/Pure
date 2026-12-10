import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query"
import { toastError } from "@/shared/toast"

// Meta a query or mutation can carry. The global error handler reads it.
interface ErrorMeta extends Record<string, unknown> {
  // Title of the error toast. Without one the default title is shown.
  errorTitle?: string
  // The query or mutation shows its own error, so the handler stays quiet.
  silent?: boolean
}

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: ErrorMeta
    mutationMeta: ErrorMeta
  }
}

function handleError(error: unknown, meta: ErrorMeta | undefined) {
  if (meta?.silent) return
  toastError(error, meta?.errorTitle)
}

// createQueryClient builds the client of the app. Every failure of a query or a
// mutation becomes a toast here, so a feature only names the title (meta).
export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => handleError(error, query.meta),
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) =>
        handleError(error, mutation.meta),
    }),
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
    },
  })
}
