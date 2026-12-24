/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { QueryClient } from '@tanstack/react-query'

/**
 * The wait the query client's own retry gives a read answered busy (`503`
 * with `Retry-After`, carried on its error's `cause`): seconds, or the time
 * to an HTTP date (a proxy's form), at most an hour, else `0`. A `503`
 * without the header, or one asking for no wait, is a fault. The same
 * reading as `retry-after.ts`, whose widgets decide to retry on it: written
 * again in a few bytes, since every page loads this module and not that one.
 */
const busyWait = (error: unknown): number => {
  const cause = (error as { readonly cause?: { status?: unknown; retryAfter?: unknown } })?.cause
  const after = (cause?.status === 503 ? cause.retryAfter : 0) as string
  const seconds = +after || (Date.parse(after) - Date.now()) / 1000
  return seconds > 0 ? Math.min(3600, seconds) : 0
}

/**
 * The read retry of the query layer: a read is asked again only when the
 * instance answered it busy, once, and never before the wait it named (plus a
 * jitter of at most a quarter, so the readers it refused do not all come back
 * at once). A fault, a refusal or a deadline is never asked again on its own:
 * a retry doubles the work when the server is busiest. The widget offers its
 * own Retry.
 */
export const retryBusyOnce = (failureCount: number, error: unknown): boolean =>
  !failureCount && busyWait(error) > 0

/**
 * The wait before a read is asked again: a busy answer's `Retry-After` plus
 * up to a quarter; for a query that retries faults itself, a doubling
 * backoff from one second (TanStack's own for its first five tries). The
 * wait is already capped ({@link busyWait}), so a huge `Retry-After` from a
 * proxy cannot overflow the browser's timer and ask again at once.
 */
const busyRetryDelay = (failureCount: number, error: unknown): number =>
  busyWait(error) * (4 + Math.random()) * 250 || 1000 << failureCount

/**
 * Creates a fresh QueryClient.
 *
 * In the browser, islands do NOT call this directly: they share the page's
 * client through {@link getPageQueryClient}. It stays for server-side renders
 * (a field specimen rendered to a string), where one client per render is the
 * only safe scope — a module-level client on the server would be shared by
 * every request the process answers.
 */
export function createIslandQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        retry: retryBusyOnce,
        retryDelay: busyRetryDelay,
        // A focused tab reads again (TanStack's own default, `refetchOnWindowFocus`).
      },
    },
  })
}

/** The page's one client, created on first use. */
let pageQueryClient: QueryClient | undefined

/**
 * The QueryClient every island mounted on this page shares.
 *
 * One client per page is what lets two islands asking the same question — four
 * KPI tiles over one endpoint, two grids over the same rows — share one request
 * and one cached answer, and what lets a write made through one island refresh
 * every other island showing the same data.
 *
 * Sharing is safe because no island clears the cache wholesale: every
 * `invalidateQueries` / `resetQueries` in the island tree names a `queryKey`
 * (held by `query-client-key-guard.test.ts`), and cross-island refreshes that
 * are not about the same query still travel on the event bus.
 *
 * Browser-only: never call this during a server render.
 */
export function getPageQueryClient(): QueryClient {
  pageQueryClient ??= createIslandQueryClient()
  return pageQueryClient
}

/**
 * Mark every cached answer no mounted island is still reading as stale.
 * Called when a client-side navigation replaces the page's content, right
 * after the outgoing surface's islands unmounted.
 *
 * Stale, not dropped. A swapped-in surface that asks a question already
 * answered remounts from the cached answer — no skeleton — and refetches it in
 * the background, because an invalidated query refetches on mount regardless
 * of `staleTime`. That holds for the {@link READ_ONCE_QUERY_OPTIONS} readers
 * too, whose `staleTime: Infinity` would otherwise keep a revisited surface on
 * the answer it read the first time. Dropping them instead made every revisit
 * a cold load.
 *
 * Inactive queries only: the islands OUTSIDE the swapped region (the shell's
 * own) are still mounted and still reading theirs, and a navigation is no
 * reason to refetch what they show. Invalidating per query through the cache,
 * rather than `invalidateQueries`, is what keeps this a type-scoped call the
 * key guard (`query-client-key-guard.test.ts`) sanctions by name.
 */
export function staleInactivePageQueries(): void {
  pageQueryClient
    ?.getQueryCache()
    .findAll({ type: 'inactive' })
    .forEach((query) => query.invalidate())
}

/**
 * Options that make a `useQuery` behave like the hand-rolled
 * `useEffect` + `fetch` + `useState` reads it replaced.
 *
 * The page QueryClient's defaults are {@link retryBusyOnce} and
 * `refetchOnWindowFocus: true` — deliberately, for the data surfaces that were
 * written against them. A read that used to be a bare effect had NEITHER: it
 * fired once, and a failure was final. Migrating such a read without pinning
 * these two would silently change two observable behaviours — a busy answer
 * would be asked again after its wait, and returning to the tab would re-issue a
 * request the surface never used to make.
 *
 * `staleTime: Infinity` completes the shape: the effect ran on mount and never
 * again, so nothing may re-fetch it on a remount either.
 */
export const READ_ONCE_QUERY_OPTIONS = {
  staleTime: Infinity,
  retry: false,
  refetchOnWindowFocus: false,
} as const
