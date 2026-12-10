import type { ComponentType, ReactElement, ReactNode } from "react"
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query"
import {
  render,
  renderHook,
  type RenderHookOptions,
  type RenderOptions,
} from "@testing-library/react"
import { createQueryClient } from "@/app/query-client"

type Wrapper = ComponentType<{ children?: ReactNode }>

interface ProviderOptions {
  // Pass one to read or fill its cache from the test.
  queryClient?: QueryClient
  // Providers a component needs inside the query client (a sidebar, ...).
  wrapper?: Wrapper
}

// A fresh client for every test, so that no cache leaks from one to the next.
// It is the client of the app, which does not retry.
export function createTestQueryClient(): QueryClient {
  return createQueryClient()
}

function wrapperFor(queryClient: QueryClient, Extra?: Wrapper) {
  return function TestProviders({ children }: { children?: ReactNode }) {
    const tree = (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    return Extra ? <Extra>{tree}</Extra> : tree
  }
}

export function renderWithProviders(
  ui: ReactElement,
  options: ProviderOptions & Omit<RenderOptions, "wrapper"> = {},
) {
  const { queryClient = createTestQueryClient(), wrapper, ...rest } = options
  const result = render(ui, {
    ...rest,
    wrapper: wrapperFor(queryClient, wrapper),
  })
  return { queryClient, ...result }
}

export function renderHookWithProviders<Result, Props>(
  hook: (props: Props) => Result,
  options: ProviderOptions & Omit<RenderHookOptions<Props>, "wrapper"> = {},
) {
  const { queryClient = createTestQueryClient(), wrapper, ...rest } = options
  const result = renderHook(hook, {
    ...rest,
    wrapper: wrapperFor(queryClient, wrapper),
  })
  return { queryClient, ...result }
}
