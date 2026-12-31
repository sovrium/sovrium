/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DEFAULT_REQUEST_IDLE_TIMEOUT_SECONDS, MAX_SILENT_ANSWER_SECONDS } from './server-lifecycle'

/**
 * How long a page waits for its reads: the one engine figure every wait of a
 * page's draw ends on (a read the server draws itself, the page data plan's
 * block), counted from the page's arrival, as the listener's idle guard counts
 * a silent request.
 *
 * The page stops waiting {@link PAGE_ANSWER_MARGIN_MS} before the guard would
 * answer it in the engine's place (`SOVRIUM_REQUEST_IDLE_TIMEOUT_S`, 10 s by
 * default, so 8 s), and arrives with the parts it could not draw still
 * loading: their elements read them after load. The read is not stopped for
 * that: it stays bounded by the request deadline.
 *
 * A guard set so short that the page would wait less than the margin leaves it
 * no wait worth having: the page then waits as with the default guard, and the
 * guard answers a page whose read is slow (its busy page).
 */

/** What a page keeps of the idle guard's deadline to draw and send what it has. */
export const PAGE_ANSWER_MARGIN_MS = 2000

/** The idle guard's deadline, in milliseconds, for a guard of `guardSeconds`. */
const guardDeadlineMs = (guardSeconds: number): number =>
  Math.min(guardSeconds, MAX_SILENT_ANSWER_SECONDS) * 1000

/**
 * How long a page waits for its reads from its arrival, under an idle guard of
 * `guardSeconds`: the guard's deadline less {@link PAGE_ANSWER_MARGIN_MS};
 * `undefined` when that leaves less than the margin itself.
 */
export const pageReadWaitMs = (guardSeconds: number): number | undefined => {
  const wait = guardDeadlineMs(guardSeconds) - PAGE_ANSWER_MARGIN_MS
  return wait < PAGE_ANSWER_MARGIN_MS ? undefined : wait
}

/** The page's wait under the engine's own idle guard: 8 s. */
export const DEFAULT_PAGE_READ_WAIT_MS =
  guardDeadlineMs(DEFAULT_REQUEST_IDLE_TIMEOUT_SECONDS) - PAGE_ANSWER_MARGIN_MS

/** The page's wait under `guardSeconds`, the default one when the guard leaves none. */
export const pageReadWaitOrDefaultMs = (guardSeconds: number): number =>
  pageReadWaitMs(guardSeconds) ?? DEFAULT_PAGE_READ_WAIT_MS
