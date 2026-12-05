import { QueryClient } from '@tanstack/vue-query'

/** The app's one query client — the auth store resets it whenever the identity changes. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1 },
  },
})
